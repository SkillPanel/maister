# In-node questions

The workflow engine's rules for a question a node asks inside itself. `area-brief` names
*Decision areas from the brainstorm*, and `finding-brief --patch-file` names *Findings that need a decision*. Both verbs' rows, and `import`'s, are in `references/verbs.md` § *The verbs some steps call*.

A gate is not the only question a run asks. A node's prose may ask its own — a clarification,
an opt-in that decides whether a later stretch runs, a decision between approaches, or a loop
that offers a second pass — and those questions are in the node because the graph cannot say
them. They follow the same driver, and only the driver:

| The run's driver | An in-node question is |
|---|---|
| absent, or `kind: terminal` | asked in session, exactly as the node's *Asks* part describes it |
| `kind: cockpit` whose `features` list `question-sets` — driving the run directly, or a dispatched run (engine skill, *A dispatched run is told by its `dispatch_id`*) | **suspended to the operator** as a question set (*When a question suspends*) |
| any other — a cockpit without that feature, dispatched or not, or the legacy `kind: dispatch` | **never asked**; the node takes the default its *Without question sets* line names, and records that it did |

`orchestrator.driver.features` is the driver's own list of what it carries, seeded by whatever
started the run (a sub-run's freeze copies its parent's); the engine only reads it. Without
`question-sets` in it the driver cannot carry a question set. Decide this once, when the run
starts, like the gate mode.

**From the first question a step asks:**

- **One choice, one name.** When a document of this step already marks the choice, ask it in the
  marked line's own words and no others, any context in its options, and record those words as its
  `question`. A document written after you asked uses your question's words. In other words, under another id,
  the next checkpoint asks it again (*A product choice left open*).
- **A typed answer is used in full.** Record all its words as the `answer`, also when they open with an
  option and ask for more. What they ask beyond the choice, do, or tell the person in one plain sentence
  that you do not; never drop it without a word. For a detail it leaves out, use the recommended one and say
  which you used, in your reply and in the document. Ask again only when nothing was recommended,
  once, with complete answers (*How a question is asked*). Send the detail alone beside the `answer`,
  as `detail`: the writer joins the two and credits the person with their own words only.
- **An answer is recorded once,** under the question that was asked. Never make up an id for a
  question nobody asked: what else the words settle goes in that answer's `decision` and in the
  document.

## How a question is asked

**A decision a delegate returns is asked.** It is never skipped, never accepted on your behalf
because the recommendation looks clear or the task simple, and never logged without asking:
documentation is not consent.

**Asked in session, a question offers answers, never their categories.** A question that
invites a correction or an addition offers the corrections and additions themselves: concrete
candidates generated from what the node found — its open gaps and its weakest inferences — each
one an answer that can be folded in as it stands, beside the option that changes nothing, with the
user's own words through Other folded in as typed. Never offer an option such as "add
something" whose only effect is a second question asking what kind of thing to add.

**Every answer offered is complete.** Picked as written, it can be carried out with no second
question: the limit, the time or the case it depends on stands in it ("until 21:30, then hold it
until 9:00", never "a set limit"). An option that needs a detail is split into complete
ones, the two to four likeliest. "More details", "Investigate first" and "Choose individually" are
ways to answer, not answers. This holds in session, in a question set and for a decision area.

**An answer in the person's own words may leave a detail open.** Use the recommended detail, and tell
the person which one you used, in your reply and in the document. Ask again only when nothing was
recommended, once, and then with complete answers. **It may also ask for more than the choice**: "18:00, and
say who is affected" is recorded whole, and the rest is done or plainly declined.

**A recommended set is offered as one single choice, never as empty checkboxes**, since a
multi-select cannot pre-tick anything. Offer the bundles instead, as one single-select — "Every
suggested item (Recommended) / Only the first / Choose individually" — the
recommended bundle first, and open a multi-select only behind "Choose individually". An empty
set the user may want is a bundle of its own ("No extra constraints"), never an unticked
recommendation.
<!-- codex
Codex's question tool has no multi-select. Behind "Choose individually" each item is a
yes-or-no question of its own, "Yes" first and marked `(Recommended)` where the item is
recommended, three to a call: the set's multi-select question goes on a page of its own, at
most three of its options a page, its id unchanged on every page, and `gate-brief --ask
--patch-file` splits each page into those questions. The items answered yes, across the pages,
are the selection, recorded once under the question's id after its last page. After an outcome of `none` or `host` on any page of a split multi-select, or a refused call on its
first page, ask the whole split question again from its first page: that page's record retires
the note, and the later pages build it again.
-->
<!-- opencode
opencode's question tool asks a multi-select whole: behind "Choose individually" the set's
multi-select question is one question with `multiple: true`, never split into pages, and the
labels chosen are the selection, recorded once under the question's id.
-->

**A question carries its own context, and never points at "above".** This is the floor, on
every tool. Whatever a question or a tab refers to travels in its own text: an assumption to
confirm is stated in its tab, an issue to decide carries its file, line and what is wrong in its
tab, an "Accept all N" question lists the N items, one line each, a draft to approve is named
with what it settles, a retry-or-skip question says what failed and why, and a decision area's
question names the area, why it matters and each alternative in a line. Each option's
description says what choosing it does or costs; where the tool shows no option descriptions,
that goes in the question, a line per option. Text printed before the picker may never reach
the screen, so nothing the user needs may depend on it.

**A question says what is decided, never how to answer or where a file is.** Whoever reads a
question may not be at a terminal and has never seen the task folder. So the question, its
header, its `why`, and every option's label and description leave three things out:

- **No instruction for answering**: what to type, which word to start with. A way to answer is
  an option of its own, named for what it does ("Investigate first"), and what you do when it is
  taken belongs to the step's instructions, never to the label.
- **No file path, link or command**, unless the file is itself what is decided: an issue's file
  and line, a file to resolve, a document to add to. Where to look travels as data or as material:
  `evidence`, `cites`, a decision area's `sketches`, More details.
- **No workflow word**, by engine § *Speaking to the user*: a phase by its title, never an id, a
  code or a state key.

Two lines are the exception, and only in a terminal picker whose slots are full or kept for
choices: the typed "details" (*More details*, below) and the line that names the options left
out. Neither is ever part of a set that suspends.

**Each option opens with what sets it apart.** An option's label, and its description when it
has one, starts with the words that tell it from the question's other options, before any
wording it shares with them: "Keep their own sessions, and look again later" against "Run them
inside the step's session" — never two options that open with the same words and differ only at
their ends, which a reader scanning the list takes for the same option. A short shared verb whose
next word already differs ("Continue to the browser checks" / "Continue without browser checks") is
fine; a shared clause is not. Only the opening is governed: an option may still bundle several
decisions. This holds for every option a person reads — a gate label in a definition, a question
asked in session, a set that suspends. A set whose two options of one question share their first
three words is still asked as written; `gate-brief` adds an `option-openings-shared` warning
naming them, for the next set to be worded better.
<!-- rich-picker -->

**Claude Code shows no option previews.** A person decides from the question and the options'
descriptions alone, so never give an option a `preview`. The question carries what is weighed
— a draft, a section or a brief to approve as its points, a line each — and each description
says what choosing that option leads to. The terminal draws about the first 2,000 characters
of a question and cuts the rest, so keep a question under 1,800: what does not fit is left to
More details, which writes it out whole. Text written before the call is not always drawn
before the question, so nothing the person needs to decide may rest on it.
<!-- /rich-picker -->

**More details — one request, one rule.** Offer **More details** as the last option of every
question whose full context is longer than its question and descriptions hold: a gate (the
gate brief lists it), a decision area, a draft or section to approve, a page of fix-loop
decisions, assumptions to confirm. Its description: "Write out the full context, then ask this
again. Nothing is recorded." When the options already fill the tool's slots, end the question
with `Type "details" for the full context.` instead; a typed "details" is the same request,
however it arrives: the tool's free-text answer, or a message in place of an answer. A decision
area that offers "Investigate first" is asked that way where the tool lists four options, whatever
its count of alternatives: a choice needs a slot, and the write-up can be asked for by typing
(*Decision areas from the brainstorm*).
Asking for it, either way, is **not an answer**: nothing is recorded, no state is written, and
the question stays open. Your next message is the full context, and the call after it is the same
question, with the same options, in the same turn — at a gate, as its `details:` call says:
1. **At a gate**: the brief's `details:` call, and what `references/gates.md` § *Terminal mode*
   says for this host — on Claude Code that call prints the gate asked again with the full brief
   as its question, asked whole in place of a message.
2. **At a decision area**: what *Decision areas from the brainstorm* says for this host — on
   Claude Code the area asked again with its write-up as the question; composed by hand, every alternative with a short description, its pros and
   cons, then the recommendation and why; then the same area again.
3. **At any other question**: the full context of each item — an issue's file, line, what is
   wrong and what each option changes; an assumption and what it rests on; a draft or section
   in full; a failure's cause and what each way on would do — then the same question again.
<!-- rich-picker -->

**Where the engine prints the re-ask, that question is the full context.** At a gate and at a
decision area on Claude Code the engine prints the question asked again with the write-up as its
text: ask it with nothing written before it. When the write-up did not fit, the question closes on a line naming
the file that holds the rest and what it holds. That line is the person's way to it: pass it as
printed, and never write what it names out yourself. The anti-pattern and the self-check below
are for context you compose.
<!-- /rich-picker -->

> **ANTI-PATTERN**: Do NOT record More details, or treat it as a choice and move on. It asked
> for text, and the question is still unanswered.
>
> **ANTI-PATTERN**: Do NOT answer More details with headlines, a summary of the summary or a
> pointer to a report or the dashboard. What the user asked for is the text the screen did not
> show them.

> **SELF-CHECK after More details is chosen**: does your message enumerate every item the
> question rests on, whole? Is your next call the same question with the same options? If not,
> STOP and write it first.

Under a driver More details is never taken: a question set carries each question's full
context in its own fields, `why` and the options' descriptions, and the cockpit shows it.

## A fact is what no answer would change

**Ask only what the run does not know.** A question whose answer earlier phases already
recorded — visual assets or browser checks for a change the analysis found has no user
interface — is not asked: say the answer in one line where the question would have been
("Browser verification: off — this change has no user interface") and record it as a settled
one, as the sort below says.

**A fact is what no answer would change.** The test is one question: would a different answer
change what the product does, or who may do it? When it would, the question is a choice, not a
fact. A question worded "should" is never a fact. A choice is asked, or classed as a choice
(*When the policy classes a question* gives the raise-only triage), never settled as a fact.

**That test sorts every question a step would ask, three ways,** before the first is asked:

- **Settled**, when the answer is no: the code, a project standard or another of the project's
  documents answers it, an earlier answer or decision of the run already covers it, or it is
  housekeeping that leaves the product as it is whichever way it goes. The step takes the
  answer, asks nothing, and records one decision on its own summary, `{decision, by: run,
  rationale, question_id}`: the answer, what settles it (the file, the standard, the document,
  the earlier answer) and the id it would have been asked under. Nothing is settled without that
  record, and the writer warns of a `by: run` item that names nothing
  (`run-decision-unreasoned`, `references/writing-state.md` § *Writing state*). The next
  checkpoint lists it under "Decided by the run"; a person who disagrees sends the step back
  with a note naming it, and the step, run again, asks it.
- **A product choice**, when the answer is yes: asked of the step's person, as this reference
  says.
- **A technical choice**, when it is a choice only in how the thing is built: real alternatives
  that differ in cost or risk, none of which changes what the product does or who may do it, and
  that no project standard or existing code already decides — a library, a data structure, where
  code lives, the order of a migration. It is asked, marked for the step's technical person (*A
  technical choice*). In doubt between these two it is a product choice.

Test them in that order. A question a project standard or the existing code already decides is
settled, with the standard or the file as its rationale, before it is weighed as a technical
choice: only a question nothing decides is a choice of either kind. The existing code decides a
question only for what it already builds: how an existing screen or command behaves is a reason,
not an answer, for a new one.

Sorting never lowers a class, and never turns a choice into a fact to shorten the list.

**A recommendation settles nothing.** What settles a question is named, and outside the step: a
file, a standard, a document, an answer. The step's own judgement is none of them — a
recommendation, whether its own, a delegate's or a report's, a practice no project standard
states, or the answer that looks obvious. A recommendation is the recommended option of the
question it belongs to, or a line of the step's `summary`. It is never a `decisions` item: the
next checkpoint would list it as decided before anybody chose.

**The sort is the same at every ask level.** The run's autonomy ceiling, its policy and its
driver say who answers a choice and who approves a checkpoint; none of them makes a choice a
fact. A step settles no more under one ceiling than under another, and reads no ceiling as
approval already given. What a ceiling lets the run settle, the classing writer settles from
the set the step sends it (*When the policy classes a question*), never the step with a
`by: run` item of its own. None of them makes a fact a question either: the step sorts before it
builds the set, in every run, and what the sort settles is recorded with what settles it and is
never sent for classing. Only a choice is sent, and the policy classes that.

**A recommendation never drops or narrows what was asked for.** The task states what done means
— its description, its acceptance criteria or "done when" lines, the research question — and the
recommended option keeps every one of them. An option that narrows one may still be offered, its
description naming the criterion it gives up, but it is never the recommendation. Before
recommending, read what earlier steps left uncertain: the `open` risks in `prior-context` and
the open questions of any research the run imported. Where one of them says a criterion may be
read two ways, recommend the reading that keeps every criterion whole, and say so in the
question. The person may still choose the narrower reading; the run never makes it the default.

## Stories and pages

**One topic is one drafted story.** Requirement gathering never splits one behaviour into single
facts asked one by one. The questions that belong to one topic are drafted into one user story,
or journey, and asked as one question: the actor, the entry point, the action, the resulting
state change — what is stored and what is audited — and what is visible afterwards, each part
filled with the reading the run's evidence best supports. Keep the story's own words to 120
characters, in its question and in the summary's `stories`; its id, "Story: " and "Accept it?" do not
count, and its parts stay on lines of their own. Its options are answers: accept the
story (the recommendation, its reason naming what the defaults rest on); accept it with the
corrections the run lists — its weakest defaults, each changed to the next-best reading; and a
concrete alternative story where one exists. More details is last while a slot is free, and the
person's own story goes through Other. Each story is one decision, asked under its own id — the
node's declared story id, then the topic as a short slug — and never folded into an accept-all.
A question stays on its own only when its answer changes no story: which existing component to
reuse, whether visual assets exist.
A story's question lists its parts, a line each, then each correction the corrections option
applies, a line each. Those lines and that option's label name the same corrections in the same
words: the label sums up exactly what the lines list, so neither names a correction the other
lacks, and the alternative story's label names that story, never a correction.

**Independent items go in pages; decision areas go one at a time.**
A picker call holds up to four questions, one tab each. Items that stand on their own — the fix
loop's per-issue decisions, confirmations of the run's own assumptions, drafted stories that do
not depend on one another — are asked four to a page, further pages following in the same
turn. A later page opens by saying, in one line, how many questions are left ("Two more scope
questions"), so the user knows the end is near.
<!-- codex
On Codex a call holds **three questions at most**, and a question three options of its own:
items go three to a page, and a split multi-select's yes-or-no questions count one each. Codex
adds None of the above, with a note for the person's own words, to every question itself, so no
option is Other, and its tool has no free-text field: a free-text question is asked as typed text
after the call.
-->
<!-- opencode
On opencode a call holds any number of questions and a question any number of options, so a
question set is one call, never paged: what this section asks four to a page goes in that one
call, and More details keeps its slot as an option (a typed "details" is the same request).
opencode offers a typed answer on every question itself: that is the Other these sections name,
so no option is Other.
-->
<!-- copilot
The question tool takes a message and a form, and the engine builds the call: never compose a
form by hand, except a free-text property a node's own section names beside a set. Write the questions as a question set — `{ask?, headline?, questions: [...]}`,
each question with the fields *When a question suspends* lists, every option with its `id`,
its `label` and its `description` — to `<run>/.state-patch.json`, then run `gate-brief
--state=<state> --node=<the asking node> --ask --patch-file=<run>/.state-patch.json`. It prints
the call's arguments as JSON, below a `question:` line: pass the JSON whole and unchanged, its
`requestedSchema` with `type` and `required` included. It holds every question of the set as one
form, a property per question keyed by the question's id, and it carries what the tool would
otherwise hide: each option's description, the question's `why` and the recommendation ride in
the property's description, and the recommended option's title reads `(Recommended)`. The engine fills an answer in
only where the question is known to be no product choice. Any other opens on "No answer yet", whose
value is empty: never record it, ask that question again in a set of its own, and add no `default`
to it. The answer names each question by its id and each choice by its option id; record it as
above, with the chosen option's label as the answer. The patch file is deleted once the call is
printed. Write the set as plain text, because the form shows markdown as typed: no `**` and no
backticks. A header is a short noun phrase in sentence case, with nothing after its last word
— the form adds a colon of its own — and every word spelled out: "Specification", never
"Spec". A decision area is asked from `area-brief --ask` (*Decision areas from the brainstorm*).
-->
<!-- codex
The question tool is `request_user_input` — not listed, it is among the deferred tools, as
`message_user__request_user_input`; with neither there, the printed page is asked as plain text
(`references/gates.md` § *Terminal mode*) — and the engine builds the call: never compose one by
hand. Write each page as a question set — `{ask?, headline?, questions: [...]}`, each question
with the fields *When a question suspends* lists, every option with its `id`, its `label` and its
`description` — to `<run>/.state-patch.json`, at most three questions a page and a multi-select
alone on its page with at most three of its options, then run `gate-brief --state=<state>
--node=<the asking node> --ask --patch-file=<run>/.state-patch.json`. It prints `{questions:
[{id, header, question, options: [{label, description}]}]}` below a `question:` line: pass the
JSON whole and unchanged. Each question keeps its id, its header cut to 12 characters, its
question and `why` in the text, and its options with their descriptions, the recommended one
first and reading `(Recommended)`; options past three are named in the question, for the
person's note. A multi-select is split into one yes-or-no question per option, its id the
question's with `-<n>` after it. A page of more than three questions, split ones counted, is
refused with `gate-brief-page-oversized`, the patch file kept: page it. The engine writes the
label map beside the record, and the answer comes back by label; record it under each question's
id with the chosen option's label as the answer, and a split question's yes answers, every page
answered, as its one answer. After the call the verb prints a `typed:` line: a free-text question
the node's own section names beside the set is asked then, as typed text, and its reply is that
property's value, taken on your word. The patch file is deleted once the call is printed. Write
the set as plain text, with no `**` and no backticks.

A refused call, an empty result (`host`) or None of the above with no note (`none`) is never
an answer: run the page's own `--ask` call again — it records the page afresh and retires the
note — then ask the page as plain text in your message, and end the turn; the person types the
answer in the next turn, and that reply is the answer, on your word. After an outcome of `none` or `host` on any page of a split multi-select, or a refused call on its
first page, ask the whole split question again from its first page: that page's record retires
the note, and the later pages build it again.
-->
<!-- agy
The question tool is `ask_question`, and the engine builds the call: never compose one by
hand. Write the set as `{ask?, headline?, questions: [...]}`, each question with the fields
*When a question suspends* lists, every option with its `id`, its `label` and its
`description` — to `<run>/.state-patch.json`, then run `gate-brief --state=<state>
--node=<the asking node> --ask --patch-file=<run>/.state-patch.json`. It prints `{questions:
[{question, options, is_multi_select}]}` below a `question:` line: pass the JSON whole and
unchanged. One call holds the whole set, a question to an entry, with no page limit, and a
multi-select is asked as one. A question's text holds the question, its `why` and a line
`- <label>: <description>` per option that has a description; its options are plain labels, the
recommended one first and reading `(Recommended)`. The CLI adds Write-in itself, so no option
is Other. The engine writes the label map beside the record, and the answer comes back by
label; record it under each question's id with the chosen option's label as the answer, and a
multi-select's labels, joined by `, `, as its one answer. After the call the verb prints a
`typed:` line: a free-text question the node's own section names beside the set is asked then,
as typed text, and its reply is that property's value, taken on your word. The patch file is
deleted once the call is printed. Write the set as plain text, with no `**` and no backticks.

An answer of `User Skipped`, an empty result or a refused call is never an answer: run the
set's own `--ask` call again — it records the set afresh and retires the note — then ask what it
prints. In print mode nobody can answer: stop and tell the person to continue in an interactive
session.
-->
<!-- opencode
The question tool is opencode's `question` tool, and the engine builds the call: never compose
one by hand. Write the questions as a question set — `{ask?, headline?, questions: [...]}`, each
question with the fields *When a question suspends* lists, every option with its `id`, its
`label` and its `description` — to `<run>/.state-patch.json`, then run `gate-brief
--state=<state> --node=<the asking node> --ask --patch-file=<run>/.state-patch.json`. It prints
`{questions: [{header, question, options: [{label, description}], multiple}]}` below a
`question:` line: pass the JSON whole and unchanged. Each question keeps its header, cut to 12
characters, its question and `why` in the text, and its options with their descriptions, the recommended one
first and reading `(Recommended)`; a multi-select is one question with `multiple: true`. The
engine writes the label map beside the record, and the answers come back by label, one list per
question in call order; record each under its question's id with the chosen option's label as
the answer. After the call the verb prints a `typed:` line: a free-text question the node's own
section names beside the set is asked then, as typed text, and its reply is that property's
value, taken on your word. The patch file is deleted once the call is printed. Write the set as
plain text, with no `**` and no backticks.

A dismissed question, an empty answer or one shown as Unanswered is never an answer: run the
set's own `--ask` call
again — it records the set afresh and retires the note — then ask the set as plain text in your
message, and end the turn; the person types the answer in the next turn, and that reply is the
answer, on your word.
-->
For assumption confirmations alone, "Accept all N as stated (Recommended)" may come
first — its question listing the N assumptions, one line each — going through the items only
when the user asks to. **Decision areas are never paged and never offered as accept-all**:
research's solution convergence, product design's convergence and direction areas, and any step
whose choices shape what comes next are asked one area per call, each with its full context,
because a later area can depend on an earlier answer. `area-brief` renders each area from the
brainstorm's file (*Decision areas from the brainstorm*); an area composed by hand names the
area, why it matters, each alternative in a line with its key pro and con, and the
recommendation with its reason, and offers More details while a slot is free. An area with more
alternatives than the options hold offers the recommended one and its strongest rivals and
names the rest in the question, for the user to type.
<!-- plain-picker
In a decision area, the message's last line before the ask is the recommendation:
"Recommended: <alternative> — <reason>."
-->

## An option only a person can take

Some answers say that a person did something outside the run: copied a file in, uploaded,
approved, fixed, installed, signed in. Only that person can give such an answer. When the run
takes it, it records an act that nobody performed.

- **Mark it.** Such an option carries `person_act: true` in the question set. The engine cannot
  tell such an option from its label, so the node declares it. Without the marker the option
  reads as an ordinary one.
- **Never recommend it, and never default to it.** A set that recommends a `person_act` option,
  or names one as its `default`, is refused, both by `write-state`'s classing write and by
  `gate-brief --request`. Recommend an option the run can take, or none.
- **The run never settles it.** A question offering a `person_act` option needs a person,
  whatever its class: the classing writer never records it `by: run`. Where somebody can be
  asked, it is asked. Where nobody can be asked, it takes its default `by: default`, and that
  default is always an option the run can take. When no such option lets the step go on, the
  step fails, and its summary names what a person must do.
- **Never invent one to recover.** A step that failed at something the engine does for it does
  not ask a person to do it by hand. An import is the main case: a source `import` skipped is
  handled as the step's import rule says.

A node that records its own `by: run` decisions, in a run whose policy classes no questions,
holds itself to the same rule. The writer sees no options there, so nothing checks it.

## A technical choice

A choice that only shapes how the thing is built is for the step's technical person, not for
whoever owns the product. *A fact is what no answer would change* says which questions those
are; this section says what the mark does.

- **Mark it.** The question carries `addressee: technical` in the question set, and a decision
  area carries the same key in the areas file (`references/decision-areas.md`). A question for
  the step's own person carries no `addressee`. The mark changes who is asked and nothing else:
  the question, its options, its recommendation and its default are written as for any other.
- **Where it routes, it needs the reader's agreement.** Under a driver that carries question
  sets the request names the addressee on the question, for the driver to send it there. A step's
  own word would move a question away from its person, so the mark is kept only with the verdict
  of the agent `maister:question-reader`: dispatch it for each marked question, as the brief's
  `technical:` line says, its prompt the question text and each option's label and description
  and nothing else, and copy its verdict onto the question as `reader: {verdict, reason}`. On
  `agree` the mark stays. On a `raise`, or with no verdict, the request drops it with a
  `question-addressee-dropped` warning and the question is asked of the step's person. When the
  session cannot dispatch the reader, or it returns no well-formed verdict, send no `reader`: the
  step never writes or edits a verdict itself. For a decision area, add the verdict to that
  area's entry in the set `area-brief --patch-file` wrote, and change nothing else in it.
- **In session, it says what it is.** One person answers every question there, so no reader is
  dispatched and nothing is routed. The question carries one sentence on a line of its own,
  after why it matters: "A technical choice: it shapes how this is built, not what the product
  does or who may do it." `gate-brief --ask` and `area-brief` add it themselves.
- **The answer is recorded like any other.** One a driver relays keeps `addressee: technical` on
  its decision.
- **The mark is no class.** It settles nothing and lowers nothing, and a policy that classes the
  question reads it as it would unmarked. A reader's `raise` still lifts the class (*When the
  policy classes a question*).

## The subject of a question

A question may say what it is about, for a driver to send it to the person who owns that
subject as well as to the step's person.

- **Only when the task names it.** Write `subject` on a question, or on a decision area, only
  when the task's own text — its story, spec or prompt — names what the question is about. Never
  guess it; in doubt, leave it out.
- **Two kinds.** `{kind: product-scope}` is a question about what the product does or who may do
  it. `{kind: role, about: "retention period"}` is a choice a named role decides, `about` in the
  words the task uses for that role, at most four words and 40 characters: a match key, never a
  sentence. `about` is required for a role and optional for product scope. The plugin keeps no
  list of roles.
- **Never beside `addressee`.** A technical choice is about no product scope and no role; the
  set is refused with both.
- **No reader.** A subject adds people to ask and removes none, so the step's word is enough.
- **Where it shows.** Under a driver it rides on the request's question and on the decision an
  answer the driver relays records. In session nothing shows it and nothing routes it.

## Decision areas from the brainstorm

A convergence node asks its decision areas from `area-brief`, which finds the file the brainstorm
wrote through the node's `with: decision_areas` and renders each area from it. The file's shape,
its check and the few labels the verb adds are in `references/decision-areas.md`. The area ids,
and the order they are asked in, are the file's.

**A direction area is not asked here.** When the file opens with an area carrying
`directions: true`, that area belongs to the gate whose continue marks a direction: the verb never
lists, asks or checks it, and an `--area` naming it is refused as unknown. Once that gate's answer
carries a mark, every area the verb renders carries the line `Chosen direction: <direction
title>` in its question and write-up, so each rule is decided for the direction already chosen.
Nothing is added to answer: the line is a fact the run recorded, never an option.

**In session, one area per call**, in the file's order, each from its picker, with the plugin
root written as its absolute path rather than the variable (the invocation contract in this
skill's `SKILL.md` says why):

<!-- rich-picker -->
```
node ${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs area-brief --state=<run>/orchestrator-state.yml --node=<the convergence node> --area=<area id> --json --picker=rich
```

Pass `question`, `header` and `options` to the question tool as given, and record the answer
under the printed `question_id`, `convergence-decisions-<area id>`. On More details, run the same
command with `--details` added: it prints the area asked again, its write-up as the question.
Pass its `question`, `header` and `options` in place of the area's, with nothing written before
it, and record the answer under the same `question_id`; More details itself is never recorded.
When the write-up did not fit, the question closes on a line naming the file that holds the rest:
pass it as printed, and write none of what it names out yourself. A picker whose `details` is
`typed` lists no such option: its question ends by asking for "details" to be typed, and a typed
"details" is that same request.
<!-- /rich-picker -->
<!-- copilot
```
node ${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs area-brief --state=<run>/orchestrator-state.yml --node=<the convergence node> --area=<area id> --ask
```

It prints the question tool's arguments as JSON, below a `question:` line: pass the JSON whole
and unchanged, its `requestedSchema` with `type` and `required` included, never rebuilt, and
record the answer under `convergence-decisions-<area id>`. On More details, run the same
command with `--details` added, print its output as given, then ask the same area again with
the same arguments; nothing is recorded.
-->
<!-- codex
```
node ${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs area-brief --state=<run>/orchestrator-state.yml --node=<the convergence node> --area=<area id> --ask
```

It prints the `request_user_input` call as JSON, below a `question:` line: pass the JSON whole
and unchanged, never rebuilt, and record the answer — the label chosen, its alternative's id —
under `convergence-decisions-<area id>`. More details is asked through None of the above's note,
"details": run the same command with `--details` added, print its output as given, then ask the
same area again with the same arguments; nothing is recorded. With neither question tool in the
session, ask the printed area as plain text (`references/gates.md` § *Terminal mode*). A refused
call, an empty result or None of the above with no note is no answer: run the same `--ask` call again, then ask the area as
plain text in your message, and end the turn; the person types the answer in the next turn.
-->
<!-- agy
```
node ${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs area-brief --state=<run>/orchestrator-state.yml --node=<the convergence node> --area=<area id> --ask
```

It prints the `ask_question` call as JSON, below a `question:` line: pass the JSON whole and
unchanged, never rebuilt, and record the answer — the label chosen, its alternative's id —
under `convergence-decisions-<area id>`. More details is a listed option: run the same command
with `--details` added, print its output as given, then ask the same area again with the same
arguments; nothing is recorded. `User Skipped` or an empty result is no answer: run the same
`--ask` call again, then ask what it prints.
-->
<!-- opencode
```
node ${CLAUDE_PLUGIN_ROOT}/skills/workflow-engine/scripts/workflow.mjs area-brief --state=<run>/orchestrator-state.yml --node=<the convergence node> --area=<area id> --ask
```

It prints the `question` tool's call as JSON, below a `question:` line: pass the JSON whole and
unchanged, never rebuilt, and record the answer — the label chosen, its alternative's id — under
`convergence-decisions-<area id>`. On More details, run the same command with `--details` added,
print its output as given, then ask the same area again with the same arguments; nothing is
recorded. A dismissed question, an empty answer or one shown as Unanswered is no answer: run
the same `--ask` call again,
then ask the area as plain text in your message, and end the turn; the person types the answer
in the next turn.
-->
<!-- rich-picker -->
The `rich` profile offers the recommended alternative and its strongest rivals, each with its
description, and names the rest in the question for the user to type.
<!-- /rich-picker -->
<!-- copilot
The plain profile offers every alternative as a label; the question carries each alternative's
line and ends with the recommendation and its reason.
-->
<!-- codex
The call offers three alternatives at most, the recommended one first, each with its
description, and names the rest in the question for the person's note; the question carries
each alternative's line and the recommendation and its reason.
-->
<!-- agy
The call offers every alternative as a label, the recommended one first, and the question
carries each alternative's line and the recommendation and its reason.
-->
<!-- opencode
The call offers every alternative, the recommended one first, each with its description; the
question carries each alternative's line and the recommendation and its reason.
-->

**Under a driver with question sets**, every area goes in the node's first request. Run the verb
with `--patch-file=<run>/.state-patch.json` in place of `--area` and `--json` — after a revise,
`--area` repeated names the areas the note reopens — and it writes the question set to the patch
file and prints its path. Then suspend with `gate-request --node=<node>
--patch-file=<run>/.state-patch.json`, which builds the request from it, every question's
`details` included (*When a question suspends*). A `policy-hash-mismatch` warning
means no area carries `triage`; the request still goes.

**When the node's `with:` names `sketches`**, a mockup folder relative to the task directory, every
area offers one more choice, "Investigate first", and a `visual` area carries its sketches, the
page of each alternative found in the folder and the gallery, as `references/decision-areas.md`
lists under *Sketches and Investigate first*. The sketches are data and material, never question
text: `sketches` (each `{option, path, section?}`) and `gallery` on the picker's output and on each
entry of the set, and the write-up closes with them. Without the key nothing changes.
<!-- rich-picker -->
The sketches close the write-up and no option names one. "Investigate first" is the last option of
every such area, after up to three alternatives, in the slot More details has elsewhere: the
question ends `Type "details" for the full context.` instead, below the line naming any
alternative that did not fit, and `details` is `typed`.
<!-- /rich-picker -->
<!-- copilot
The message says what "Investigate first" does in a line of its own, the form offers
`investigate-first` before More details. After the call `area-brief --ask` prints a `check:` line
and the question of what to check: only when "Investigate first" is chosen, send that question as
your message, word for word, and end the turn; the reply is the area's check, taken on your word.
No check is suggested. The sketches are in the write-up that More details prints.
-->
<!-- codex
The call carries only the choice: two alternatives at most, the recommended one first, then
"Investigate first" in the last slot, and the alternatives that did not fit named in the
question. After the call `area-brief --ask` prints a `check:` line and the question of what to
check: only when "Investigate first" is chosen, send that question as your message, word for
word, and end the turn; the reply is the area's check, taken on your word. No check is
suggested. The sketches are in the write-up that More details prints.
-->
<!-- agy
The call offers every alternative, the recommended one first, then "Investigate first" and More
details as the last options. After the call `area-brief --ask` prints a `check:` line and the
question of what to check: only when "Investigate first" is chosen, send that question as your
message, word for word, and end the turn; the reply is the area's check, taken on your word. No
check is suggested. The sketches are in the write-up that More details prints.
-->
<!-- opencode
The call carries the choice: the alternatives, the recommended one first, then "Investigate
first", then More details. After the call `area-brief --ask` prints a `check:` line and the
question of what to check: only when "Investigate first" is chosen, send that question as your
message, word for word, and end the turn; the reply is the area's check, taken on your word. No
check is suggested. The sketches are in the write-up that More details prints.
-->
With `--patch-file` each entry's options end with `investigate-first`, `allow_other` is written
true, and `why` stays the area's own.

Read each answer this way:

- **An alternative's id or title** is the choice.
- **"Investigate first", or own words asking for something to be looked at,** is an investigation:
  the option's id, its name given as the answer, or the person's own words (`{other: …}` under a
  driver). It is told by what it asks, never by its first word. Check what the words name; when
  none are given, check what the area leaves least certain (the recommended alternative's main
  drawback, then any pro or con no file backs) and say what you checked. Record the answer under
  the area's question id as given, check it from the code or the docs, add one line to the area's
  record, then ask the same area again under the same question id, in a follow-up round. In
  session the write sends both answers, the re-asked one with the next `round` (2, then 3). Under
  a driver the areas a check was asked for go in one follow-up request, `--area` repeated. The
  later round's answer is the one in effect (*When a question suspends*). Once the rounds are
  spent the area stays open for the next gate, with the finding in its risk.
- **Own words naming an approach not in the list** are an option asked for midway: confirm it in
  one line, and the node's prose says what follows.
- **A typed "details"** is none of these: it is the More details request, so print the write-up
  and ask the same area again, recording nothing and spending no round.
<!-- copilot
What to check is asked in a message of its own once "Investigate first" is chosen. An option
asked for midway comes through the list's Other (type your answer). A reply naming an approach,
not something to look at, is read as one too.
-->
<!-- codex
An alternative named only in the question, or an option asked for midway, comes through None of
the above's note. A typed check naming an approach, not something to look at, is read as one,
confirmed in one line as above.
-->
<!-- agy
An option asked for midway comes through Write-in. A typed check naming an approach, not
something to look at, is read as one, confirmed in one line as above.
-->
<!-- opencode
An option asked for midway comes through the answer typed in place of a choice. A typed check
naming an approach, not something to look at, is read as one, confirmed in one line as above.
-->

Two warnings go with `sketches`. Neither is a fallback: the question is still printed, so pass it on
unchanged, and relay the warning in the node's summary.

| Warning | What it means |
|---|---|
| `area-sketches-missing:<folder>:<area id>` | A `visual` area has no sketch for any alternative, or the folder is absent. The area names no sketch; this is expected when the run drew nothing |
| `area-sketches-invalid:<value>` | `sketches` is not a literal, task-relative path: no `${`, not absolute, no `..`, `/`-separated. No area names a sketch; "Investigate first" is still offered |

**When the file cannot be used**, the verb prints one warning on stderr, exits `0` and gives
nothing to ask from — under `--json`, `{ok: true, fallback: true}`; under `--ask`, no output;
with `--patch-file`, no file:

| Warning | The file |
|---|---|
| `decision-areas-missing:<path>` | was not written; `:not-declared` when the node names none, `:producer-not-completed` when its brainstorm did not complete |
| `decision-areas-unreadable:<path>:<code>` | exists but cannot be read |
| `decision-areas-invalid:<path>:<fault>` | failed the check, its first fault as `<reason> at <path>` |
| `decision-areas-stale:<path>:<source>[:<detail>]` | no longer matches the markdown it was written from; `:source-unreadable` when that markdown cannot be read, `:source-not-declared` when it is not the markdown the brainstorm declares |
| `decision-areas-unwritable:<patch path>:<code>` | was read, but the question set could not be written to the patch file; nothing was written. `EEXIST` means another write holds the patch file's temp, or a crash left one; it is reclaimed after a minute, so running the set form again after a minute is fine. `EACCES` or `EPERM` means the run directory refuses writes, so neither the composed set nor the request can be written either: stop and report the run directory as unwritable rather than composing into it |

Each means the same: compose every area from the brainstorm's markdown, as the node prose
describes, with the question ids it names, and say in the node summary which warning made it do
so. Apart from the `decision-areas-unwritable` cases above, do not run the verb again for the
next area, and never edit the file to make it pass — it is the brainstorm's.

Its refusals name no state write and leave nothing written:

| Refusal | Response |
|---|---|
| `area-brief-state-unreadable` | `--state` cannot be read or parsed as a state document. Nothing was written. Point `--state` at the run's `orchestrator-state.yml` — the run directory this node belongs to — and run the verb again. |
| `area-brief-unknown-node` | `--node` names no node of the run, or names a gate, which is asked from its own brief. Nothing was written. Name the convergence node that is asking its decision areas and run the verb again; no state write fixes this. |
| `area-brief-not-running` | The node's status is not `running`, and only a running node asks. Nothing was written. Name the node that is asking, or start it first through `write-state`, then run the verb again. |
| `area-brief-unknown-area` | An `--area` id is not in the file; it is judged only once the file passed its checks. Nothing was written. Take the area ids, in order, from the file named in the node's `with:` — the message lists them — and run the verb again. |

## Findings that need a decision

A review step — the specification audit, the verification fix loop — asks each finding that
needs a person as its own question, after the fixes it makes without asking. The node writes the
findings to a JSON file in the run (its reviewer returns them in this shape) and builds the set
with `finding-brief`:

```
{"findings": [{"id": "empty-upload", "severity": "critical",
  "title": "Server crashes on an empty upload",
  "evidence": "src/upload.ts:42 reads body.length of undefined",
  "cites": [{"path": "src/upload.ts", "lines": {"start": 40, "end": 44}},
            {"path": "verification/implementation-verification.md", "section": "empty-upload"}],
  "options": [{"label": "Guard the empty body", "description": "Return 400 before reading it"}],
  "recommended": 0, "reason": "One guard closes the crash"}]}
```

A finding that is a product choice has the choice's question as its `title`, and a report that marks it
(`Your choice:`) uses that title word for word, so the answer settles both. The verb adds "how should
it be settled?" to the title it asks, which counts as no other wording. Where the title is an open
point with a `harm` or left as a `choice` whose harm got graver since the person last read of it, the question
holds that harm too, so one answer closes it: ask it as printed. What would mend a point is in no such question. A
`note:` that prints a question about several numbered points closes each one it holds with one answer: ask it
whole, under the id it gives, and never point by point. Where the person accepts only some of them, ask about those
alone, each in its own words, and leave the others open.

`id` is kebab-case, unique, and short enough that `<node>-findings-<id>` keeps the question id rule
(*When a question suspends*): at most 41 characters in all, so an id has at most 31 less the node id's
length — 21 at `spec-audit`, 19 at `verification`, 15 at `issue-resolution` — and a longer one
refuses the list naming the id and its limit; `severity` one of critical, high, medium, low, warning, info;
`options` one to three, the reviewer's proposed change first, then the alternatives it names;
`recommended` an option's index, `"accept"`, or null; `reason` required with a recommendation;
`cites`, optional, the places the finding rests on — each file with the line range it names,
then the report section that discusses it — in the question's `cites` shape (below), a malformed
one refusing the list. They become the question's `cites`, and the file each names a section of
— the report — its `evidence`; a finding that cites nothing carries neither. The findings file is
never evidence and never cited: it only restates the question, and a cite naming it is dropped
with a warning. Unknown keys are refused. The verb composes each finding as the question
`<node>-findings-<id>`, most severe first, its options ending with **"Accept the risk and list
it"**. The node's prose declares `<node>-findings`, so a policy classes every finding through
that one id.

From there the set is any other in-node set: the classing write when the run classes questions,
then the asking — paged in session, one request under a cockpit with question sets — and the fold,
one decision per finding. What each answer does is the node's: a chosen change is applied, an
accepted risk is a `tradeoff` risk with the question's id in `accepted`, and in `point` the name of the earlier open
point it is, when it is one (one with a `harm` or left as a `choice` only where the question holds its words); a finding nobody could be asked about stays an `open` risk
unless the policy settled, defaulted or held it, and a held choice goes on provisionally until a
continue approves it.

**An item whose recommendation is to leave it is not a decision.** A pre-existing info item
that predates the change, recommended "leave", is not asked: record it in the node summary's
`risks` as `{risk: <item and the fix, if wanted>, tag: followup}`, so the end of the run lists
it. When such items arrive beside real decisions, the page carries at most one "Leave all N
for later (Recommended)" choice for them, never one tab each.

**Triage first when more than about eight issues need a decision**: one question showing the
counts by severity and offering "Go through them, most severe first", "Only the critical ones
now — the rest become open risks for the checkpoint", and "Continue as is".

When the fix loop's stopping point ends undecided (§ *When nobody can be asked*), the go-on
choice is recorded as not taken. The not-taken record is

```
{decision: "Not taken: the loop ended undecided", by: default, question_id: verification-go-on}
```

When the classing writer already recorded an item for the stopping question in this attempt,
under either id (`verification-go-on` or `verification-fix-loop`), that item is the record and
the node sends none, and the summary's `recommends` reason says the loop ended undecided and
that the default or held choice listed under that id was not taken — a held or default "One
more round" included, so the checkpoint never reads it as a round approved. Under a driver
without question sets nothing is asked: the findings stay `open` risks, or take what the policy's
class gives them.

A file the verb cannot reach is a fallback — compose the same questions from the reviewer's
findings and say which warning made you: `finding-list-missing:<path>` (no file, or
`:outside-run`), `finding-list-invalid:<path>:unreadable` (the file cannot be read),
`finding-list-unwritable:<patch path>:<code>` (the set could not be written; `EEXIST` clears after a
minute). A file of the wrong shape is a refusal. Its refusals leave nothing written:

| Refusal | Response |
|---|---|
| `finding-brief-state-unreadable` | `--state` cannot be read or parsed as a state document. Nothing was written. Point `--state` at the run's `orchestrator-state.yml` and run the verb again. |
| `finding-brief-unknown-node` | `--node` names no node of the run, or names a gate. Nothing was written. Name the reviewing node that is asking its findings and run the verb again; no state write fixes this. |
| `finding-brief-not-running` | The node's status is not `running`, and only a running node asks. Nothing was written. Name the node that is asking, or start it first through `write-state`, then run the verb again. |
| `finding-brief-undeclared` | The node's prose declares no `<node>-findings` question id, so no policy could class its findings. Nothing was written. Ask the findings as the node's prose says without the verb, or add the declaration to a workflow you own, then run it again. |
| `finding-brief-list-invalid` | The findings file is not JSON, or breaks the shape above; the message names the first problem and spells the shape. Nothing was written. Rewrite the file as `{"findings": [ … ]}`, each finding with the keys above, and run the verb again. |

## The fix pass of the specification audit

The verification fix loop's idea, scaled down, before any code exists. The workflow engine's `spec-audit` node
prose (development and performance) carries it. The spec auditor grades each finding
*fixable* — one clear change, no scope or behaviour change beyond what the spec, the
requirements or an earlier answer already implies — or *needs decision*, and names the change.

1. **Apply without asking** every fixable finding, in **one fix pass**: the specification
   creator in its amend mode, called with the model and effort `dispatch-model`
   prints for it (`references/verbs.md` § *Model and effort on every agent call*), applies exactly those changes to `implementation/spec.md` (and to
   `analysis/requirements.md` where a fix reaches it). The audit report stays the auditor's —
   the run never edits or annotates it.
2. **Re-audit once, and only when a fix changed a requirement.** A fix that adds a planned test
   case, a limit or a sentence stating an existing requirement more precisely needs no
   re-audit. The re-audit rewrites the report; its new fixable findings are not fixed again.
3. **No progress stops it**: a fixed finding coming back, or a fix the creator could not apply,
   stays open.
4. **Record the fixes**: each in the node summary's `fixes_applied` as `{finding, change}` (and
   the re-audits in `reaudit_count`), never as a decision, so the gate lists it as fixed by the
   run.
5. **Ask each finding that needs a decision on its own**, as § *Findings that need a decision* says: the
   auditor's decision findings become one question set through `finding-brief`. The chosen
   changes go to the specification creator in one more amend pass, with no re-audit; an accepted
   risk becomes a `tradeoff` risk with the question's id in `accepted`, and in `point` the name of
   the earlier open point it is, when it is one; a finding nobody could be asked about stays open unless the
   policy classes it.
5a. **A change to the whole set** (§ *A change to the whole set*) costs one amend pass and one
   auditor call, and no re-audit. Copy the specification and the requirements as they stand to
   a folder `workflow.mjs scratch-dir --for=spec-before-change` makes. Call the specification
   creator in its amend mode once, with the chosen changes of the findings decided in that round
   and the person's note, as their own change; this one pass replaces step 5's amend pass for that
   round. Then call the spec auditor once in its **Re-check mode**, with the model and effort
   `dispatch-model` prints for it, handing it the findings still open (`open_findings`: the
   findings decided in that round as well as the unanswered ones), the note (`change_note`), the
   copies (`spec_before`, `requirements_before`), the documents now and the report's path; it
   writes no file, and returns each open finding `resolved` or `still_open`. Write
   `verification/spec-audit-findings.json` from what it returns: each
   `still_open` finding copied whole from the previous file, and each new finding (with no
   `caused_by_change` key, its `id` the re-check's `name`). Run `finding-brief` on it for a
   follow-up set, or record "Nothing left to decide" as that section says when the file holds
   no finding. Record the call in `recheck_count`, beside `reaudit_count`. The audit report is
   never rewritten.
6. **What the specification approval is handed**: only the findings still open — undecided, not applied, or found
   by the re-audit — as `open` risks with their `change`, the critical ones first; a finding
   about something outside the change as a `followup`. The gate's revise suggestions come from
   those alone, never from a fix already made.

## A dispatch closed out partial

**A dispatched node's outcome is its close-out grade, mapped rather than judged.** A node carrying
`dir:` is recorded `waiting` while its dispatch runs, and its outcome is the grade the dispatch's
close-out carries — `success`, `partial` or `failed`, given by the worker, or by whatever closed
a dispatch the worker never closed. The engine never grades on a worker's behalf:

| Close-out grade | Dispatched node | Run |
|---|---|---|
| `success` | `completed` | continues its walk; the declared outputs are exposed |
| `partial` | unchanged, stays `waiting`; `completed` when the held item is already resolved | asks the held-dispatch question, and its answer decides (below), unless the dispatch's ledger entry records the publish in `closeout.prs` or its `needs: [permission]` follow-up is `resolved`; then nothing is asked |
| `failed` | `failed` | ends `RUN-FAILED: dispatch <dispatch-id> failed`, unless a downstream node declares `on: failure` or `on: always` |
| a stopped dispatch | `stopped` | stops outright, as for a stopped child run |
| no close-out yet | unchanged, stays `waiting` | nothing is recorded |

A dispatched node — a `workflow:` node carrying `dir:` — waits while its worker runs in the
member repository. When the dispatch's close-out is graded `partial`, the work was done but
something is still held, and the node asks one question while still `waiting` (the grade
table above). It asks only while the hold is live: when the dispatch's ledger entry
records the publish in `closeout.prs`, or its `needs: [permission]` follow-up is
`resolved`, the node is recorded `completed` with a `by: run` decision naming what resolved it,
and nothing below is asked. The driver publishes the pull request and records it in its ledger;
nothing in the run pushes. A pull request is recorded there as `{repo, number, url}`, and the
decision names its `url`. Its shape is fixed; only the `<…>` parts are filled, from the
close-out — `<what is held>` names the branch or the pull request that is held, read from its
summary or its held-command report, and `why` gives its summary in one line. Neither carries a
command, or advice to run one, such as a push the worker suggests, even when the close-out does:
delivery is left to whoever publishes.

```
{"questions": [{"id": "<node>-dispatch-held", "header": "Dispatch held",
  "question": "<Node title> closed out partial: its work is done, but <what is held> is still held. How does the run go on?",
  "why": "<the close-out's summary, in one line>",
  "allow_other": false,
  "options": [
    {"id": "accept", "label": "Accept the work as done", "description": "Records <node> completed and the held item as an open risk; the run goes on."},
    {"id": "redispatch", "label": "Dispatch the node again", "description": "Sends <node> to its member repository as a new dispatch; nothing after it runs until that one closes out."},
    {"id": "stop", "label": "Stop the run", "description": "Records <node> stopped and ends the run here; the held item stays held."}]}]}
```

No option is recommended and the set names no default, so nothing continues on its own. More
details is never offered: the question carries what is held in its own text. It is never sent
through the classing write, so no policy settles it.

**A held item already resolved is not asked about.** Before asking, read the dispatch's ledger
entry (the driver's `ledger` verb, op `query`). When its `closeout.prs` records the
dispatch's pull request, or its `needs: [permission]` follow-up is `resolved`, what was held has
happened: record the node `completed` with one decision naming what resolved it, `by: run`, its
`rationale` the ledger entry that shows it —
`{decision: "Held item resolved: pull request <url> recorded", by: run, rationale: "The
dispatch's ledger entry records the pull request."}`, `<url>` being the `url`
of the pull request's `{repo, number, url}` entry, or `{decision: "Held
item resolved: follow-up <id> resolved by <resolved_by>", by: run, rationale: "The dispatch's
ledger entry records the follow-up as resolved."}` — and ask nothing. Never
`by: operator`: nobody answered. Otherwise the question is asked exactly as above.

- **In session** it is asked with the question tool, the same question and the same three
  options.
- **Under a cockpit whose `features` list `question-sets`** the waiting node writes the set to
  the patch file and suspends with `gate-request --node=<node> --patch-file=<the patch file>` —
  whose brief takes a `waiting` node only when it carries `dir:` — exactly as *When a question
  suspends* says. The answer is folded as any set's.
- **Under any other driver** nobody can be asked, and the run stops (*When nobody can be asked*).

After the fold, one `write-state` records what the answer decided:

| Answer | The write |
|---|---|
| `accept` | the node `completed`; its summary's `risks` gains `{risk: "Held after dispatch: <what is held>", tag: open}` |
| `redispatch` | the node `pending`; the ready set dispatches it again through the umbrella runtime's `envelope` verb, as a new dispatch |
| `stop` | `task.status: stopped`, the node and every unexecuted node `stopped`, then `run-complete` |

## When a question suspends

Under a driver that carries question sets, a node asks what it would have asked in session —
the clarifications, the opt-ins, the decisions, the bundles — and suspends on them instead of
taking their defaults. These rules hold:

- **Everything known goes in the first request.** At its first asking point the node gathers
  every question it can form there into one set, one entry per question, and suspends once. A
  question it could form there is never held back for a later round.
- **A follow-up only for what an answer raised, at most two rounds.** When an answer raises a
  question the node could not have formed before — a follow-up, another refinement round, a
  retry after a spent budget, the fix loop's stopping point — the node may send one more set for
  those questions alone, in the same attempt. An attempt sends at most three requests: the first
  and two follow-up rounds. The engine numbers each request's `round` (1, 2 or 3) from the answers
  already recorded, and stamps each answer folded from a follow-up with it, which is how it counts
  them; the question set a node writes never carries `round`. Within one
  attempt, a later round's answer to the same question is the one in effect: the earlier round's
  stays as history and is never counted as a choice, even when the follow-up words the question
  differently.
  Past the third, `gate-brief --request` refuses `gate-brief-rounds-spent`, writes nothing, and the
  question takes its named default below, recorded `by: default`.
- **Write before asking, every round.** Whatever the node needs after the answer — its analysis,
  its draft, the candidates each option stands for, and the answers of the earlier rounds,
  already recorded on its summary — is on disk before each round suspends: the answer may come
  back to a fresh session, which continues from the files.
- **No cap.** A set holds as many questions as the node has. The four-to-a-page limit belongs to
  the terminal picker, which pages a long set in one turn; it is never written into a request.
- **Each question's `id` keeps the question id rule**: a lower-case letter first, then lower-case
  letters, digits and hyphens, 2 to 41 characters in all — the shape of a node id. A declared id
  with a suffix counts whole (`<node>-findings-<finding id>`, `convergence-decisions-<area id>`),
  and a set with an id outside the rule is refused before anything is asked, the rule in the
  message.
- **Each question carries its own context**, by the floor above: `question` the question itself,
  `why` what makes it matter, each option's `description` what choosing it does or costs, and
  `recommended` on the recommended option, its reason in its description. A "(Recommended)" typed
  into a label, or a description opening "Recommended:", is read as that flag when nothing else
  says which option is meant; the request states the outcome, every option of a question with a
  recommendation `recommended` true or false and no label or description keeping the words, so
  nothing reading it has a recommendation left to work out. `header` is a
  sentence-case title of at most 12 characters, spaces counted, that names the subject on its
  own ("Held texts"): a picker shows no more. In place of a longer one the engine shows the
  question's `id` in words, less the words every id of the set opens with, and cuts at a whole
  word only what still does not fit, so end the id on the words that name the subject too
  (`quiet-hours-held-texts`). Where two of one set would read alike, the engine keeps
  the words that set them apart, else numbers them. `details`, optional, is the question's full write-up as markdown, shown
  on demand beside it; `area-brief` writes it for each decision area. The multi-choice flag and `allow_other` (the operator's own words, on
  unless said) are per question; the flag is read under the question tool's own spelling too. `default` is what a non-answer would take, the recommendation when
  absent. `triage` is carried as written; for a decision area the engine writes it when a
  matching policy classes the area. `addressee`, optional, is `technical` on a question for the
  step's technical person (*A technical choice*), and is left out on every other.
- **An option says what people will see or get**, in words they know from using the product. A code,
  a constant, a field or a message id stands in a label or description only when it is itself what is
  decided, and then after the plain words: "Tell them the link has expired", never "Return E410".
- **A recommendation names its evidence.** A question with a recommended option whose reason
  rests on an artifact lists it in `evidence`: paths relative to the task directory, or to the
  repository when no such file is in the task directory — `["analysis/gap-analysis.md",
  "src/storage/schema.sql"]`. The request carries each path repository-relative. A path
  that is absolute, leaves the repository or is not on disk is dropped with a
  `question-evidence-dropped` warning, never refused; with none left the key is left out, which
  reads as no evidence given. `area-brief` and `finding-brief` fill it themselves.
- **A question may name the places it rests on.** `cites` lists them beside `evidence`, each
  `{path, lines?: {start, end}, section?}`: a file found as an evidence path is, a line range in
  it (whole numbers from 1, `start` no greater than `end`, equal for one line) and a section's
  anchor without the `#` — `[{"path": "src/orders/checks.ts", "lines": {"start": 12, "end": 30}},
  {"path": "verification/implementation-verification.md", "section": "issue-3"}]`. `evidence` stays plain paths. A
  cite that is not that shape, or whose file is absolute, outside the repository or not on disk,
  is dropped with a `question-cite-dropped` warning, never refused; with none left the key is left
  out. `finding-brief` fills it from each finding's own.
- **A question may carry sketches of its options.** `sketches` lists them, each `{option, path,
  section?}`: an option's id, a file found as an evidence path is and, for a drawing inside a
  longer document, its anchor without the `#`. `gallery` is the one page that shows them
  together. This is where a question's pictures go, so that no path sits in its text. A sketch
  that is not that shape, names no option of its question or is not on disk, and a gallery that
  is not on disk, is dropped with a `question-sketch-dropped` warning, never refused. `area-brief`
  fills both from the folder its node's `with: sketches` names.

How it runs: the node writes `{ask?, headline?, questions: [...]}` to the patch file and runs
`gate-request --node=<itself> --patch-file=<the patch file>`, which suspends exactly as a gate
does (`references/gates.md` § *Driver-suspended mode — the write order*). The answer is folded as *A question set
answered* says, and the node carries on `running` with the answers recorded on its summary.
A node a gate's revise re-ran asks again in its new attempt only what the note reopened or added
(`references/gates.md` § *Revising at a gate*), its rounds counted afresh from 1; every other answer
stays in effect, kept by the writer as recorded (an answer with no `attempt` is the first), and the earlier answers stay on the summary
as history, each stamped with its `attempt` — the `question_id` is the question across attempts.
Anywhere else — no feature, a set the verb refuses as unsupported, or a round past the third —
nothing is asked and the default is taken. Asking in session anyway is never right: nobody is there.
A request a driver may answer with one change to the whole set is read as *A change to the whole set* says.

## A change to the whole set

A driver may answer a request not by answering its questions but with one change to the whole
set: a note saying what is to be different. The engine records it as one `by: operator`
decision on the node's summary marked `rework: true`, with the note. The answers picked beside
the note are recorded as usual; only the questions left unpicked stay unanswered. Every earlier
change record stays listed beside it as history. A change is an answer, never
a steer: the gate after the step is still asked, and nothing here walks past it. A request
offers a change only where its set is marked (``(rework, `<id>`)`` on the question-set line, beside
``clarification`` where both apply), and a person in a terminal never gets one: their own words
on a question and the checkpoint's revise stay what they were.

When the node resumes and finds a change record of the round just answered — its attempt the
current one, its round equal to the rounds answered in this attempt — it:

1. Reads that change record from its summary. A change record of an earlier round is history,
   applied when that round was; it is never applied again.
2. Applies the note to its own artifacts as the *named by a revise* row of the node conventions
   says, keeping every answer the note does not touch. The node's **Re-run.** part says how its
   artifacts are revised from a note. Record the reply to each line of the note
   (`references/node-summaries.md` § *Replies to a change*) before step 3: the follow-up shows them,
   else the next checkpoint.
3. Then either sends one follow-up set with the questions still open, the ones the change
   reopened and the ones it added, or records that nothing is left. A question the change
   reopened is listed under `reopened` in the patch file; one never answered in this attempt
   needs no listing. The follow-up is the next round, and counts toward the rounds of the attempt.
4. When nothing is open, reopened or added, and for a finding set nothing is still open after its
   narrow re-check, records `{decision: "Nothing left to decide after the change: <what the
   change settled, in one line>", by: run}` on its own summary, in the write that records the
   change applied. It sends no request and goes on, saying so in its headline and summary.

A node that declares more than one question set on a marked line spells every question id with
its declared id as the prefix (`<declared>-<topic>`), so each maps to its declared id; an id that
neither equals a declared id nor starts with one carries no change. The whole id keeps the 41-character question id
rule, so the topic has 41 characters less the length of `<declared>-`, and a request that mixes marked
and unmarked ids offers no change. A choice listed as `open in the parent run:`, asked under its id,
is not counted here: the step's own questions decide.

## A product choice left open

A choice the person went past at a checkpoint stays recorded as left open
(`references/node-summaries.md` § *Open product choices*), and `prior-context` marks it: do not
settle it. **A step that needs the answer asks it under its name, in session or in a question set**, and the
choice's name is the question's id: the `question_id` is the choice's name, and the answer is
recorded `by: operator` with the question's own text beside it, so the writer closes the choice
from it. The write that records the answer prints the `chosen:` and `correct:` lines of a pick, and `words:` for an answer in the person's own; do
what they say, and the step that asks in session takes the marked line out of its document as it
records the answer.

**A choice the brief lists as `open in the parent run:` is asked under the id it prints too,** word for
word and with the ways it prints. An answer that is exactly one of them settles the parent's choice when
the parent adopts this run; any other is asked again there (`references/sub-runs.md` § *Ending, and the
re-resolve that precedes W4*).

**The run's last approval names them.** A checkpoint that nothing is sure to ask after lists each
choice still left open, with a count from the record, and the rest under More details. It asks none
of them and recommends as before. The request carries each as a note with `left_open`.

**A marked line that cannot be asked is told.** One with too few ways, or with a way the question
itself offers, is read from the documents of the steps a checkpoint closes, and the checkpoint says
"Not asked:" with the reason. Under a heading other than Open Questions / Risks only one whose question
ends in a question mark is told. A risk with the same question stands for it, whatever its tag, and the
line goes once the document is corrected or the choice settled. The person objects through the change
option; nothing is recorded, and the request carries it as a plain open point.

**A step that asks a choice still unanswered** — one its own documents mark, or one an earlier step
marked — asks it the same way: under the choice's name, which `prior-context` prints beside it as
`choice: <name>`, and in the marked line's own words. As it records the answer, it rewrites the marked
line in each of its documents into the decided wording: the line is taken out and the
answer stands under Key Decisions, "— chosen by a person". A document
that still marks it gets one warning to say the answer, unless the line stands under a heading of what
was asked or decided.

**One choice, one wording.** An answer settles a choice only when the question was asked under the
choice's name or in its words; case, spacing and closing punctuation aside. The same step, person,
time or answer proves nothing: a "Yes" to one question never settles another. So a step that asks
first and writes its document after gives the writer each asked question word for word, with its id
and its answer. The document marks one still open in exactly those words, and states an answered one
under Key Decisions, unmarked. A choice marked in other words stays open and the next checkpoint asks
it, as the write's `choice-answer-unnamed` warning says. Write nothing for it: never record an answer a
second time under another name.

**A choice settled in a revise note** is recorded on the step the revise sent back, under the choice's
name (`question_id`), `by: operator`, with the question's text, the note's own words as the `answer`,
and the `answered_by`, `on_behalf_of` when it has one, and `at` of that revise, as the checkpoint's
decision holds them. Give the step's current `attempt` and no `option`. Record it only when the note
names the answer; otherwise leave the choice open and ask it. When the person also picked an answer to
that choice beside the change, or answered it in a follow-up since, that answer stands: record nothing more. The step's brief prints the record
for each choice still open, with only the answer's words to fill in. The line of the note still gets
its reply (`references/node-summaries.md` § *Replies to a change*).

An agent that cannot ask says so in its result, and its step asks. Where nobody can be asked, the
step takes no default and settles nothing by itself: it leaves the choice open and writes what it
assumed, so the next checkpoint or the wrap-up names it.

## A settled choice asked again

A person may take back an answer the run recorded: "I didn't choose that", "ask me that one again".
Only their own request opens it. In a driven run the driver's program makes the call, never you.

1. **Find the choice.** `ask-again --state=<state>` lists the settled ones and writes nothing. When
   their words fit more than one, ask which: up to three, newest first, each with the answer on record, and
   "None of these". An entry with `can_open: false` is not opened: say its `why_not`, as it stands.
2. **Open it.** Write `{"words": "<their sentence, word for word>"}` to the patch file and run
   `ask-again --state=<state> --choice=<id> --patch-file=<patch file>`, with `--node` when two steps
   hold the id. Tell them what the run had on record, that it is taken back and that
   nothing else changed. Never say they chose or changed it: they may never have given it.
3. **Ask it** from the step the call names: the question under its id, in its recorded words, with the
   `options` printed, or with ones you write from that step's documents when they are `null`. Use
   `gate-brief --node=<step> --ask`, or `gate-request --node=<step>` in a driven run. The engine adds
   the earlier answer itself. Recommend an option only for a reason the step has of its own, never
   because it was the answer before.
4. **Record the answer** alone: one `by: operator` decision with that `question_id` on that step, no
   status and nothing beside it. In a driven run it is the request's answer block, as for any question;
   once it is given, every call says to record it, and none asks again over it.

**While it is open nothing else runs.** Every write and every verb that moves the run is refused
`state-choice-open`, and `resume-check` names the question first. An agent already at work may finish,
and its result is recorded after the answer. Another question waiting under a driver is withdrawn and
asked again afterwards.

**What the answer prints.** `same:` means nothing is redone: say so and go on. `correct:` names the
step's documents: put the new answer there before anything else. It is printed again with the answer
that keeps the later steps, and by `resume-check` until then: where the documents say it, go on. `open:` after it means later steps came
after the recorded answer, and the person is asked once more whether to keep them or stop the run: run the
call it prints as it stands, since the engine words that question. Only its two options count, or the
one word `keep` or `stop`: anything else is refused, and you ask again. A note beside the option is kept
and changes nothing. After a stop, send the closing
patch, as after a stop at a checkpoint. Kept steps are named at the next checkpoint and in `prior-context`, where
the new answer holds over what they say.

## When nobody can be asked

**Every in-node question names its default**, once, in the *Without question sets* line of its
node's *Asks* part — taken under a driver without question sets, or for a question a node
reaches after its follow-up rounds are spent. The families and what each
takes:

| The question | What is taken when it cannot be asked |
|---|---|
| A clarification | nothing is asked; the analysis or the delegate's own answers stand, and the node writes its artifact and sets its flag as a run with nothing to ask already does |
| An opt-in | the recommended option |
| A decision between alternatives | the recommended one; when nothing is recommended, the decision stays open and is recorded as a marked choice (`Your choice: <question>? → <way> — <what it changes> | <way> — <what it changes> | No leaning: <what is missing to lean to one>`) in the node's summary, which the next gate asks |
| A set offered as bundles | the recommended bundle |
| A drafted story | the story as drafted, kept in the requirements as drafted rather than confirmed |
| A loop offering another pass | the accept-as-is exit — the pass the loop would have added is not taken, and the following gate is the operator's route back |
| A finding that needs a decision (a review step's finding questions) | nothing is asked; each finding stays open as an `open` risk for the gate, unless the policy classes it |
| The automatic fix loop's stopping point | When nobody answers the stopping question — the attempt's rounds are spent, nobody can be asked, or its answer was recorded by default or by the run without the policy classing it — and a warning or critical issue is still open, the loop ends undecided: nothing is accepted on anybody's behalf, each open issue stays an `open` risk, the go-on choice is recorded as not taken, the summary recommends no way on (`recommends: {option: null, reason}`), and a critical issue left is a `stop` risk; with nothing above info open, it takes "Continue as is". |
| An exhausted recovery budget | the node is recorded `failed`, per the engine's *Node conventions*, `has a budget` row |
| A dispatch closed out partial (*A dispatch closed out partial*) | "Stop the run" — the node, every unexecuted node and the run are recorded `stopped`, and the summary carries what is held as an `open` risk; the work is never accepted and never dispatched again unasked |

`(Recommended)` appears once per question, on the recommended option, whose description (or,
without descriptions, the question) gives the reason; behind "Choose individually", no option
carries it. A multi-select whose options are separate choices, each taken or left on its own
merits (a run's standard candidates, as standards-update offers them), marks each option it
recommends.

**What is recorded.** One entry per defaulted question on that node's summary `decisions`
list:

```
{decision: "User guide off", by: default, question_id: user-docs}
```

`question_id` is the id the node's *Without question sets* line names, and `decision` is the
default this run actually took. A node that had nothing to ask records nothing. An answered question is recorded the same
way, `by: operator` (`references/gates.md` § *Before every gate*). `by: operator` is for an
answer a person gave and nothing else. A pick the question tool returned with no person's
answer behind it — Copilot CLI's autopilot, or a skipped, declined or failed question — is
recorded `{by: run, actor: {kind: host, id: copilot}}`, and an approval-class one is refused. A
question the run settles without asking anybody — a fact by the sort (*A fact is what no answer
would change*), or one the classing writer settled — is `{decision, by: run, rationale}` under
any permission mode and any driver, never written in the answer shape. A choice nobody could be
asked takes its default `by: default`, never `by: run`. Under a `cockpit` or `dispatch` driver the
writer credits an operator-shaped item with no name, `via` or `actor` to the run, unless it is an
answer the writer folded from a recorded answer block or one it already holds, sent again. An answer's
`actor.kind` names who acted — `person`, or `coordinator` for the cockpit's coordinator answering
on a person's behalf (`references/gates.md` § *Gates*, its *Provenance* item). The older string form,
`defaulted: <id> -> <taken>`, is still read as `by: default`.

**A run started under a driver has its inputs** (`orchestrator.options.inputs`, engine Step 4),
so a task description or research question is never invented: if one is genuinely missing, stop
with `RUN-FAILED: <code>` rather than inventing one.

**Two things this never defaults past.** It settles who answers, not what may be waived: an
unresolved critical issue is not proceeded past — the default fixes what is fixable and carries
the remainder into the following gate (the verification loop's exit, § *Findings that need a
decision*) — and a decision the phase owes is still *resolved* rather than skipped, since a
defaulted decision satisfies a completeness self-check and an unasked, unrecorded one does not.

## When the policy classes a question

**The fact.** When the freeze recorded `orchestrator.classes_questions: true`
(`references/writing-state.md` § *What the freeze write adds*), the autonomy policy the run applies classes in-node questions too, and one step comes first.
Without it — always under the built-in default — skip this subsection.

**The classing write.** At its asking point, before it asks anything or suspends, the node sends
the set it would ask to the writer, in one `write-state` patch on its own summary:
`node_summaries.<node>.question_set` — the same `{ask?, headline?, questions}` object the cockpit
form takes — and, optionally, `node_summaries.<node>.reasons`, `{<question id>: {rationale?,
assumption?, reversal?}}`, each one line. The writer consumes both and stores neither as sent. It
classes each question under the policy and the run's autonomy ceiling (its ask level), records the outcome on the
node's `decisions`, stores the ids still to ask as the node's `asking`, and prints them last:

```
node_summaries.scoping

ask: scope-choice
```

**Proposing a family.** A question in the set may carry `family`: the policy family the node
proposes for it. Propose, from the families the policy lists for that question, the one whose
description fits. The node brief prints the ones a proposal can take under its `asks` line, one `families (<id>):` line
per declared id with a choice to make, each family beside its description; a per-area id reads
as the declared id it extends, so that id's line applies. No line for an id, nothing to propose:
leave `family` out, and the question is classed as the policy reads it.

Propose a stricter family when a question is a choice by the fact-or-choice test (*A fact is what
no answer would change*). The writer takes a listed proposal at least as strict as the first family listed;
otherwise it classes the question under that first family and says so in a note. A carried
triage, a floor id and a band still raise on top of it.

**The writer holds a choice to that test itself.** A question whose text carries one of the
choice words — "should", "shall", "ought", "who may", "who can", as whole words — is a choice
whatever family it reads as: a lower family is never taken for it, and a fact's class (record)
is lifted to consult, which the run never settles, the triage saying `raised_by: wording`. The
list is English; a question asked in another language meets this guard only through the reader.
A class the policy sets below record — its routine choices, such as an opt-in — is left as the
policy reads it.

Propose a lower family only for a question, never a gate, and only when the answer to that test
is no for every option: nothing any option would do changes the product or who may do it. The
families line marks each lower family as needing the reader's agreement. The reader is the agent
`maister:question-reader`, a light call (the brief prints its model and effort), dispatched once
per lowering, in parallel when there are several. Its prompt holds the question text and each
option's label and description, and nothing else: never the recommended mark, `why`, `details`,
`header`, evidence, the node's reasons or a family name. Copy its verdict onto the question as
`reader: {verdict, reason}`, `verdict` being `agree` or `raise` and `reason` one line. The writer
takes the lower family only on `agree`, and only when the first family carries no floor, the
question is not worded as a choice and carries no triage. A `raise`, no `reader`, a floor on the
first family, a choice's wording or a triage each leave the first family in place, with a note
naming the cause. A `raise` counts with or without a lowering: it lifts any class below consult
to consult (`raised_by: reader`), so a verdict the reader gave unasked is never ignored. An
`agree` with nothing to lower changes nothing, and a note says so — except on a clarification.

**A step proposes for the gate that closes it by the same rule.** Its summary's `gate_family`
names a family for that gate, from the `gate families (<gate>):` line the brief prints under the
`feeds:` line. A gate has no reader, so it is never lowered: the writer takes a listed proposal
at least as strict as the row's first family, and any other leaves the first in place, with a
note on the write that sent it. When a step proposes one is `references/gates.md` § *Before
every gate — the gate brief*.

**A clarification is settled as a fact only with the reader's agreement.** A question-set line
marks its id as one with the word `clarification` ahead of it —
``**With question sets** (clarification, `clarifications`)`` — for a question that asks a person
what the task means, whose answer can read as a fact and still be a choice. The word `rework`
stands in the same parenthesis, ``(rework, `<id>`)`` or ``(clarification, rework, `<id>`)``, on a
line whose whole set a driver may change in one answer (*A change to the whole set*). A node that
declares more than one set on marked lines spells each question id `<declared>-<topic>`, and the
whole id keeps the 41-character rule, so the topic has 41 characters less the length of
`<declared>-`; a request that mixes marked and unmarked ids offers no change. A question whose id
reads as a marked one (a per-area slug, or the node's only declared id, included) and that the
autonomy ceiling would settle is settled only when it carries the reader's `agree`; with none it
is asked where a person can be, else defaulted, and a note says why. The brief prints a
`reader (<id>):` line for each marked id the run could settle: dispatch the reader for each such
question in the set, the one dispatch serving a lowering too, and copy each verdict on as
`reader`. Questions their prose does not mark — a fix loop's, a retry's, an opt-in — settle as
the policy reads them.

Failing safe: when the session cannot dispatch the reader, or it returns no well-formed verdict,
send no `reader`; the node never writes or edits a verdict itself, the first family stands, and a
clarification is asked rather than settled.

A lowered question takes the outcome of its lower class. Under a driver, a question lowered from
an approval class to a consult class takes its default with advice not obtained, where it would
have been held. A question still asked keeps the triage it was classed under: the writer stores
it on the node's summary under `asked_triage`, by question id, beside `asking`, and puts it on the
person's answer when that is recorded — so the run's record shows what was proposed, what the
reader said and which family applied, as it does for a settled question. A question
that carries a triage, a decision-area question among them, is never lowered: send no lower
family, and dispatch the reader for it only when it is marked technical (*A technical choice*). A carried triage only raises the class and adds to the
floor; it never brings a family or band of its own.

**The four outcomes.** A question the policy does not class is left to ask, with no triage; a
classed one takes one of four outcomes, by its class, the autonomy ceiling and whether anybody can
be asked:

| Outcome | When | The writer records | The node |
|---|---|---|---|
| settled | the class is within what the autonomy ceiling settles — never a consult or approval class; any driver | `by: run`, with the rationale and the triage | takes it; never asks it |
| asked | above the autonomy ceiling, and somebody can be asked | the triage under `asked_triage`, then on the answer; the id is printed under `ask:` | asks it, as the sections above say |
| defaulted | above it, nobody can be asked; a consult-class one is marked advice not obtained | `by: default`, with the triage | takes it |
| held | an approval-class question nobody can be asked | `by: default`, its triage `held: true`; with nothing recommended, no choice: `decision: "No choice yet — needs your decision"`, `no_choice: true` | goes on provisionally with it, or without one |

These are the writer's outcomes, for the questions a node sends it. The node's own sort is the
same under every ceiling (*A fact is what no answer would change*).

A class shown to a person reads in words, never as its id: `decide-alone` is "the run decides it
alone", `record` "recorded for you", `consult` "needs advice", `approve` "needs your approval".
The checkpoint, the gate brief and the dashboard print these; a session naming a class in its own
sentence uses the same words. Records keep the ids.

Under a terminal driver ask in session only the ids printed under `ask:`; under a cockpit with
question sets the request carries only those (*When a question suspends*); under any other
driver they are the unclassed ones and the ones that recommend nothing, and each takes its named
default, recorded as *When nobody can be asked* says. `ask: none` means nothing is left to ask:
ask nothing, suspend on nothing, and carry on.

**A relayed answer** to a question set lands as one `by: operator` decision per question. When
the answer block carries `on_behalf_of`, every one of those decisions carries it too
(`references/gates.md` § *Gates*, its *On whose behalf* item).

**A question offering an option only a person can take** is never settled: the writer classes
it as if the ceiling settled nothing (*An option only a person can take*).

**A question that recommends nothing.** The writer never picks an option for a classed question
with no recommended option and no `default`. Where it would be settled, defaulted or asked, its
id is printed under `ask:`: it is asked where somebody can be, and elsewhere the decision stays
open and is recorded as an `open` risk. Where it would be held, it is held with no choice taken,
and only a revise of its step settles it, the person naming their choice in the note: the
re-run step sends the question again with that option as its recommended option (or its
`default`), and the classing write holds it for a later continue to approve.

**What the set carries.** The question ids it sends are the ids the node's question-set lines
in its prose declare. A declared id reads as itself; an undeclared one reads as the longest
declared id it extends (`<declared>-…`), else as the node's only declared id. With several
declared ids and none it extends, it reads as itself, and may fall to the policy's unknown
family (only when the policy has one; otherwise it finds no row of its own). A new id that must
be classed on its own is therefore declared, never spelled as an extension. A question with no options — open text — cannot travel in a set: leave it out of the classing write
and ask it, or take its default, exactly as the sections above say.

**A held choice is provisional.** It may shape the steps after it, but nothing irreversible is
done on its strength — nothing pushed, published, sent or deleted — before a person approves it.
**The held rule:** while a choice is held for approval, a gate whose guard reads a step's value
is asked whatever its guard reads, and its continue approves the held choices; a gate guarded
only by inputs or other gates' values is still skipped (`gate-guard-false`). So the next
checkpoint the held rule asks approves it; a person who disagrees
sends its step back with a revise and a note (`references/gates.md` § *Revising at a gate*,
*For a held choice*). When no checkpoint follows, the closing node asks `held-approval` before
it closes (`references/gates.md` § *The closing checkpoint held-approval*). Say this when you
present the checkpoint in session: continuing approves what is listed as held. At the fix
loop's stopping point, with a warning or critical issue open, a held or defaulted answer is not
gone on with: the loop ends undecided (§ *Findings that need a decision*), and the checkpoint that lists
the held item is where a person decides.

**A stricter reading is carried, never a looser one.** A step's own judgement may only make a
question stricter. It carries `triage: {version: 1, class: <class>}` on the set's question, and
the writer keeps the stricter of the two. With a policy that classes nothing, the carried
triage is set aside, and so is one below consult on a question the policy itself classes not at
all: it could only settle what nothing classed, so the question is asked. Floor ids it names are
added to the question's floor; it never names a family or a band.

**What a node never does here.** It never writes a triage on its own decisions and never
carries one that lowers a class or proposes a looser reading; it never sends `asking`,
`asked_triage` or `classes_questions`, and never sends its own `by: run` or `by: default` item
for a question the writer classed, nor a `by: run` one for a question it left to ask: the writer
drops each with a note and keeps its own. It never asks a question the
writer settled, defaulted or held, and never treats a held choice as approved. A later write may
re-send the writer's items unchanged or leave them out; they stay either way. A revise's reset
clears them, so the node's next attempt sends its set again and is classed afresh.
