# Gates

The workflow engine's rules for asking a gate. `gate-brief` names *Before every gate — the gate
brief*, and `gate-revise` names *Revising at a gate*.

A gate node is a question with a closed set of options, at least one of which continues the
run. A gate with several continues tells them apart by the gate values each one sets, which a
later guard reads, and may offer no stop when one of them is the way to the end (grammar § 6). What the engine does with it follows the run's driver, and nothing else:

| `orchestrator.driver.kind` | The gate is |
|---|---|
| absent, or `terminal` | asked in session and answered in the same turn |
| `cockpit`, `dispatch` | written to a request file; the run suspends and a later turn answers it — a dispatched run's too, under either form (engine skill, *A dispatched run is told by its `dispatch_id`*) |

Decide which of the two applies once, when the run starts, from the driver block the state
file already carries. A gate never changes mode partway through a run.

The engine grants nothing and pushes nothing: publishing the work is the CLI's or the driver's.

A continue option may declare `sets` — the gate values its answer records, such as whether an
optional audit runs next (grammar § 6). This is how a gate decides an optional step in the same
question that approves the work before it, so the step itself asks nothing. The writer records
the chosen option's values on the gate from its recorded answer, on every write once the gate is
completed — the re-validation write that re-publishes a driven answer included — and a guard downstream
reads them like any node's. A gate's values are the writer's alone: never send `values` for a gate.

**Who answered, and how much a person had to see, is recorded with the answer — by the writer.
Send the answer only**: never compose provenance stamps, triage, settlement or approval items.
- **Provenance.** An answer may carry `actor`, `on_behalf_of`, `policy`, `evidence`,
  `override_of` and `unread`; the writer copies each one supplied onto the answer's decision item, and a
  driven answer's from the request file's answer block. An answer given at the terminal gains
  `actor: {kind: person, id: <answered_by>}`. The six keys are record-only: `prior-context`
  never prints them. `unread: true` says that nobody read the question, as when a standing setting approved it:
  the approval counts, but the points it listed are not read by a person, and it accepts or answers none.
- **The actor's role.** `actor` is `{kind, id}`, and `kind` names the role of whoever acted:
  `person` — a person answering for themselves, the kind a terminal answer gains — or
  `coordinator` — the cockpit's coordinator answering on a person's behalf, which names that
  person in `on_behalf_of`. The writer records the kind as sent, whatever it names, and the
  checkpoint counts operator answers by it.
- **The host as actor.** `host` is a pick nobody answered, recorded after the question tool
  returned no person's answer — Copilot CLI's autopilot, or a skipped, declined or failed
  question. The writer records it `by: run` with `actor: {kind: host, id: copilot}`, never on a
  checkpoint, and ignores a sent `actor`, `answered_by`, `via` or `on_behalf_of` on such a pick.
- **On whose behalf.** A hub may relay a person's answer to this machine. The answer then
  carries `on_behalf_of`: the name of the person the relaying side says gave it.
  - `by` stays `operator`, and `answered_by` stays the machine's operator, who still writes the
    answer.
  - The name is recorded exactly as sent and is never verified.
  - It must be one line of text.
  - It is accepted only on a person's answer. A decision recorded `by: run`, `audit` or
    `default` that carries it is refused with `state-on-behalf-of-not-operator`.
  - The dashboard shows such an answer as "<on_behalf_of> (via <answered_by>)".
  - An answer without `on_behalf_of` is recorded as it always was.
- **Triage**, under a policy that classifies the gate (`references/writing-state.md` § *What
  the freeze write adds*) and whose hash is the run's recorded `policy_hash`: the writer adds
  `triage` to the answer item, read with the family a step the gate closes proposed for it
  (`gate_family`, below), and right after it one settlement item per value the chosen
  continue `sets`; the gate's answer is still its last decision with an `option`.
- **Approvals.** A continue at a gate — or at `held-approval` — while choices are held for
  approval (`references/in-node-questions.md` § *When the policy classes a question*) approves
  every one of them: the writer records one approval item per held choice. A held question with
  no choice taken (`no_choice: true`) is never approved by a continue: it stays held until a
  revise of its step supplies the choice in its note. A revise or a stop approves nothing.
  Approvals are history: no later write and no revise removes them.

## Before every gate — the gate brief

What a gate asks is built by the engine, never written by hand. The engine reads it from the summaries the closing nodes wrote, so what those summaries say is what the user decides on.

- **Every node a gate needs writes a non-empty `summary`** in its closing `node_summaries`
  entry, in the same patch that marks it `completed`. The fields beside it — `headline`,
  `decisions` and their `by`, `fixes_applied`, `risks` and their tags — mean what the summary
  contract says (`references/node-summaries.md`), and
  every one is written for the user, by engine § *Speaking to the user*. What the gate adds:
  - **`headline`**, at most 220 characters, opens the checkpoint as *Done*; without it, *Done*
    is the summary's first sentence.
  - **`stories`**, a list of one-line strings, is what the node drafted for the person to
    confirm by going on. Every surface lists them under "Stories to confirm", ahead of the
    risks, whichever closed node wrote them. A node with none leaves it out.
  - **Nothing earlier is restated.** Before writing `decisions` and `risks`, read what
    `prior-context` prints and leave out each decision or risk an earlier node already holds,
    including an artifact's own Key Decisions that carry an earlier choice forward. A node that
    builds on an earlier answer says so in `summary`; a node that settles an earlier risk
    retags it `resolved` on the node that raised it. The one item repeated, by its `point`, is an
    `open` risk still open, or settled later (`references/node-summaries.md` § *What a risk is*).
  - **Only `open` and `stop` risks become a revise's suggested notes**, so give each its
    `change`: `{risk: "A page that lists notes with no filter would fail instead of showing them
    all. list(null) now throws.", tag: open, change: "keep every note listed when no filter is
    given: list(null) returns all"}`. How a risk and its change read is
    `references/node-summaries.md` § *In the words of the reader*, and how an `open` one names the
    option that settles it and the note to send is its § *What a risk is*.
  - **`artifacts`** name each `path` and `html` relative to the task directory, the way the
    dashboard beside them links it: `outputs/research-report.md`. The `writes:` line prints a declared
    path repository-relative, for the delegate; drop the task path before listing it. Each may
    carry a `role`: `primary`, `review`, `evidence` or `log`. Evidence and
    logs are never offered for review. A node may add `metrics`, a list of
    `{label, value, unit?, of?}`.
  - **`recommends`** — the option this node recommends at the gate that closes it, and why:
    `{option: <option id>, reason: "<a full sentence, at most 120 characters>"}`. Of several
    continues it names one. It names the gate's **revise** when the node finds its work short
    of what was agreed — a point dropped, an agreed exclusion unstated — so the gate never
    recommends going on past the gap; the reason names what is missing, and each missing point
    is an `open` risk with its `change`, which the revise offers as a suggested note. It keeps
    every stated criterion, as an in-node recommendation does (`references/in-node-questions.md`
    § *In-node questions*). `{option: null, reason}` recommends **no** option: work the node
    could not confirm — a done-when line of the task nothing showed met — is the person's to
    judge, and the reason says what. Without it the continue that turns the most steps on is
    recommended; a `stop` risk still recommends stopping on a gate that offers a stop, and a
    gate whose revises are spent falls back to the continue. **A stretch whose verification did
    not run the test suite recommends no continue either**, whatever the summary names: when it
    holds a node that ran the verification loop or declares `role: verify`, and
    `verification_context.suite_run` is `not_run`, or is not recorded for that node's current attempt, the brief marks no option, and
    each continue's consequence says why. The checkpoint then carries `recommended: {option:
    null, reason}`.
    `scoped_by_rule`, a rule the project wrote down, recommends as usual, and each continue's
    consequence says in one sentence that the full suite was not run locally by that rule, names
    its file, and owes it to the project's CI on the pushed head.
    `no_test_command`, no tests to run, recommends as usual too, and the brief says so, its
    details why; without `suite_search` it reads as `not_run`.
  - **`gate_family`** — the policy family this node proposes for the gate that closes it, when
    that gate decides more than the node settled. A gate that only confirms answers a person
    already gave reads as the policy's own family for it, and the key is left out; one whose
    continue adopts, adds or changes something is proposed the stricter family whose description
    fits. The families a proposal can take are on the brief's `gate families (<gate>):` line,
    under the `feeds:` line: with no such line there is nothing to propose. A proposal only
    raises the gate, by the rule a question's family follows (`references/in-node-questions.md`
    § *When the policy classes a question*); `null` withdraws one an earlier write made. The
    gate's request and its recorded answer then carry the family applied in `triage`, and
    `proposed` beside it whenever a step proposed one.
  - **What a verification loop hands its gate**: an issue still needing a decision is an `open`
    risk with the fix as its `change`, and where the gate offers a way back into the fixes, that
    option as its `option` and the fix to ask for as its `note`. Each, and each item below that is an
    issue, names it as `point: finding-<number>`: by it the engine puts on what the check said it
    holds up, and adds a point no risk names. An item left for later is a `followup` risk; an accepted one a
    `tradeoff`; a spent budget with a critical issue still open a `stop` risk, which makes
    Stop the gate's recommended answer. Each done-when line of the task — its acceptance criteria
    or "done when" lines — that the verification could not confirm with evidence (a passing test,
    a review's finding that it is built) is an `open` risk naming the line ("Not confirmed: <the
    line>"), and the node's `recommends` is `{option: null, reason}` naming how many.

  Items written as strings are still read (`open:`, `tradeoff:`, `followup:`, `left for later:`,
  `recommend stop:` prefixes; untagged reads as `open`); write new items typed, which is the only
  way to write a `later` one (`references/node-summaries.md` § *What a risk is*). The writer
  refuses an unknown `by`, tag or role, a fix naming neither its finding nor its change, or a
  `recommends` that is not a continue or a revise of a gate waiting on this node, or null, or lacks a one-line reason,
  or a `gate_family` that is not a family's name or sits on a node no gate closes,
  with `state-summary-item-invalid`. The engine's `feeds a checkpoint` convention names what
  belongs in each field, and the node's *Summary* part adds what is its own.
- **Every answer the user gives inside a node is recorded** on that node's summary, one
  decision per answered question:
  `{decision, by: operator, question_id, question, answer, recommended, as_recommended}`.
  `recommended` is the text of the recommended answer, and `as_recommended` says whether the
  user took it. `question_id` names the question, never its page or tab group. Send each answer
  once, with these keys; the writer adds `answered_by`, `via` and `at`, and an absent
  `as_recommended` from
  whether `answer` and `recommended` read the same, ignoring case and a trailing
  "(Recommended)" on either. A driver's answers are folded into the same
  shape by the writer; a question nobody could ask is recorded `by: default`
  (`references/in-node-questions.md` § *When nobody can be asked*). Choosing More details, or
  typing "details", is never recorded.
- **Run `gate-brief --state=<state> --node=<gate>` in its own call** — `gate-request
  --node=<gate>` in its place when a driver suspends on it, and when the gate is asked in session
<!-- rich-picker -->
  with `--ask --picker=rich`
<!-- /rich-picker -->
<!-- plain-picker
  with `--ask`
-->
  — and only after the closing write (the patch carrying the node's summary and its `completed` status)
  has succeeded. Never issue the two in parallel: a brief that reads the state
  before the write lands is refused for a summary that is about to exist. Its output is what the
  user is asked. Never write a gate question by hand.
<!-- claude-code -->
  A due gate asked in session needs no call of its own: the brief the closing write's `--next`
  or `node-brief` prints already ends with its question, the `--ask` call, below `question:`,
  `answer`, `ask again:` and `details:` lines (*Terminal mode*). Only a gate not yet due, a
  driven gate, a gate under drift or a question that could not be built keeps an `ask it:`
  line, whose call is run as printed.
<!-- /claude-code -->
<!-- copilot
  A due gate asked in session needs no call of its own: the brief the closing write's `--next`
  or `node-brief` prints already ends with its question, the `--ask` call, below `question:`,
  `ask again:` and `details:` lines (*Terminal mode*). Only a gate not yet due, a driven gate,
  a gate under drift or a question that could not be built keeps an `ask it:` line, whose call
  is run as printed.
-->
<!-- codex
  A due gate asked in session needs no call of its own: the brief the closing write's `--next`
  or `node-brief` prints already ends with its question, the `--ask` call, below `question:`,
  `ask again:` and `details:` lines (*Terminal mode*). Only a gate not yet due, a driven gate,
  a gate under drift or a question that could not be built keeps an `ask it:` line, whose call
  is run as printed.
-->
<!-- agy
  A due gate asked in session needs no call of its own: the brief the closing write's `--next`
  or `node-brief` prints already ends with its question, the `--ask` call, below `question:`,
  `ask again:` and `details:` lines (*Terminal mode*). Only a gate not yet due, a driven gate,
  a gate under drift or a question that could not be built keeps an `ask it:` line, whose call
  is run as printed.
-->
<!-- opencode
  A due gate asked in session needs no call of its own: the brief the closing write's `--next`
  or `node-brief` prints already ends with its question, the `--ask` call, below `question:`,
  `ask again:` and `details:` lines (*Terminal mode*). Only a gate not yet due, a driven gate,
  a gate under drift or a question that could not be built keeps an `ask it:` line, whose call
  is run as printed.
-->
- **`gate-brief-no-summary` or `gate-brief-value-missing`**: send the patch the message names
  through `write-state`, then run the verb again. The value-missing patch carries the node's
  whole `values` map, because a node's values are replaced whole on patch. A missing gate value
  names no patch: record that gate's answer again — the gate `completed`, the chosen option
  under `node_summaries.<gate>.decisions` — and the writer records the values the option sets.
- **`gate-guard-false`**: the gate's guard reads false and nothing asks it anyway — neither the
  skip-guard rule (`references/grammar.md` § 7) nor a held choice, which asks only a gate whose
  guard reads a step's value. Nothing is written; `gate-request` refuses the same gate and keeps
  the request file. Send the patch the message names through `write-state` — the gate, and each
  pending node of its stretch whose guard reads false, recorded `skipped` — and go on with the
  ready set. Never ask the gate in session instead.
- **`delivery-scope-invalid`**: a delivery scope this gate would approve breaks its shape — the
  file was rewritten after its step closed, or the step closed before the closing write checked
  it. The closing write's exemptions hold here too: a sanctioned absence, a `workflow:` step. One
  line per problem names the key and what to write instead. Nothing is written or asked. Rewrite the file as the lines say, then run the verb again; never ask the gate meanwhile.
- **`gate-brief-unknown-node` or `gate-brief-not-a-gate`**: the `--node` argument is wrong;
  correct it. Nothing is written. A question a node asks inside itself is not a gate: it is
  briefed from its question set (`references/in-node-questions.md` § *In-node questions*).
- **`gate-brief-reask-not-revise`**: `--reask` names an option that is not one of the gate's
  revise options it still offers; the message lists them. Nothing is written. Correct it to the
  revise option the answer named; when that option is gone because the gate reached its ceiling
  of ten, ask the gate again without `--reask`, with its continue and stop options.
- **`gate-brief-note-not-revise`**: `--ask --note` names an option that is not one of the gate's
  revise options; the message lists them. Nothing is written. Correct it to the revise option the
  answer named.
- **`gate-brief-questions-unsupported`**: a question set was sent, but the run's driver carries
  none — only a cockpit whose features list `question-sets` does, dispatched or not. Nothing is written. Do not
  suspend: in a terminal run ask the questions in session; under any other driver take the
  default the node's *Without question sets* line names and record it `by: default`.
- **`gate-brief-page-oversized`** (a Codex build only): the page holds more questions than one
  call of Codex's question tool takes — three at most, a multi-select counted as one yes-or-no
  question per option — or a multi-select beside another question. Nothing is written and the
  patch file is kept. Page the set (`references/in-node-questions.md` § *Stories and pages*):
  at most three questions a page, a multi-select alone on its page with at most three of its
  options and its id unchanged, one `--ask` each.
- **`gate-brief-rounds-spent`**: the node has had three question sets answered in this attempt —
  its first request and two follow-up rounds (`references/in-node-questions.md` § *When a
  question suspends*). Nothing is written or asked. Do not suspend: take the default
  each question's *Without question sets* line names, record it `by: default`, and carry on.
- **`gate-brief-not-reopened`**: the node's last round was answered with a change, and the
  follow-up asks again a question already answered in this attempt that its `reopened` list does
  not name; the message names the ids. Nothing is written or asked. Drop those
  questions from the set, or list under `reopened` each one the change reopened, and run the verb
  again; a question never answered in the attempt needs no listing.
- **`gate-brief-questions-invalid` for `reopened`**: the list names an id that is no question of
  the set, or it was sent when no change came before — only a follow-up after a change lists
  reopened questions. Nothing is written. Correct the list, or drop it from the patch file, and
  run the verb again.
- **`gate-brief-not-askable`**: the question set names a gate, which is asked from its own
  brief, or a node that is not `running`, which has nothing to ask. Nothing is written. Name the
  node that is asking, or brief the gate without `--patch-file`. For `--node=held-approval` it
  means another node is still owed — the message names it — or a question set was sent with it:
  finish the owed nodes first and ask the closing checkpoint from the closing node, before its
  closing patch, without `--patch-file`. For a gate while a held question has no choice yet, it means
  the gate offers no revise that re-runs any such question's step: answer the checkpoint the message
  names first — another reached gate whose revise does, else `--node=held-approval` — and revise
  the step there with the choice in your note.
- **`gate-brief-questions-invalid`**: the set itself is wrong — empty, an id missing or used
  twice, a question with fewer than two options, an option without a label, an option with the
  id `other` (reserved for an answer in the operator's own words), two recommended in a single choice, a `default` naming no option, or a key the set does not have. The message
  names the question and the field. Nothing is written. Correct the set and run the verb
  again. It also refuses a set lacking an id the classing write left to
  ask: send the same set the writer classed.
- **`gate-brief-nothing-to-ask`**: the writer settled every question in the set (`references/in-node-questions.md` § *When the policy
  classes a question*). Nothing was written or asked. Carry on with the node: the
  settled answers are on its summary.
- **`gate-brief-nothing-held`**: `--node=held-approval` in a form other than the plain one, and
  nothing is held for approval. Nothing was written. The plain brief says so in one line, exit 0,
  and is no refusal. Either way, write the
  closing patch, publish the close-out when the run is dispatched, and run `run-complete`.
- **`gate-brief-no-graph`**: the definition cannot be read, so the gate has no options to offer,
  and no node before it carries a summary. No write fixes the brief. Ask the gate with its `ask:` alone and its own
  options — in session the question is the `ask:` word for word; driven, the request's `question` is
  the `ask:` and it carries no `context` — and say nothing about the refusal: its code, its message
  and the missing summary never appear in anything the person reads. The run keeps it instead:
  before asking, and driven before `gate-request`, send the patch the message names through
  `write-state` — one `followup` risk on the gate's own summary, in the operator's words. This is
  the one gate a driven session composes its request for, from those two fields alone: each option
  is its `id` and a `label`, and `gate-request` adds what choosing it does.
- **`gate-brief-no-directions`**: the gate's continue takes a mark, and its decision areas file
  is missing, stale or invalid, or holds no area marked `directions`. Nothing is written or asked, in
  any form. When a revise of this run re-runs the step that writes the file,
  the message names it: run that `gate-revise` first. The step checks the file while it re-runs,
  with `area-brief --check`, which is refused at the gate. When none does, as in a run frozen
  before its definition declared directions, finish the run on the plugin version that started it,
  or start a new run from its documents: the person chooses.
- **A `gate-brief-graph-drift` warning** means the definition changed since the freeze. Relay
  it as it is. The brief still renders, *Next* says the next node is unknown, and the
  gate is still asked, unless refused as above. A `gate-brief-needs-unknown` warning beside it
  says the summary is the nearest recorded one, because what the gate closes is unknown; relay it
  too. The run keeps the graph it froze; the ways on are in `writing-state.md` § *When a write is refused*,
  *A changed definition never re-freezes an open run*.

**The checkpoint covers the whole stretch the gate closes**: every node the gate needs and every
other node back to the previous gate that recorded a summary, an overlay's included, their
decisions and risks pooled and tagged with the node that recorded them. Open risks with a `harm` of earlier nodes join them. A `stop` risk from any
of them makes the stop option the recommended one. One exception: when a node the gate needs
asked the decision areas of a node behind it, that node's `open` risks are left out, since they predate
the answers. A summary further back never stands in for
the closing node's own, and neither does a skipped node: without one, the brief is refused
`gate-brief-no-summary` — unless a held choice is why the gate is asked (`references/in-node-questions.md` § *When the policy classes a question*), when
its *Done* reads `Skipped.` and the held choices lead.

**A checkpoint that closes no step is briefed like any other.** Its needs name none — the gate a
run opens with — and nothing before it recorded a summary, so it shows its question and options
alone, with a *Done* line and a reason only where `display.opening_checkpoints` gives them.

**Every checkpoint says what it recommends and why.** `recommended` is `{option, reason}` on every
checkpoint the verb builds, the reason one line: the closing step's own when its `recommends`
named the option (it rides on the option too, as `reason`), else generated from what
is open and where the option leads, else none where no step is closed. The request marks that option alone. One that marks none withholds
its continue (*`recommends`*, above) or has an open point to settle first (`holds: now`) with no revise or stop advised.
The question says why, and `recommended.withheld` in one word for a driver.

**What the checkpoint shows is the verb's to compose.** The one-line ask (`<what finished> Ready
to go on?`, about the work approved, never where the run goes), the glance the question
carries above it — *Done*, *Found* (the closed step's `summary`, left out when *Done* was drawn from
it), *Next*, *Review* with the approved document first, stories to confirm, open risks, a count of what a later step handles, fixes, decisions and the user's own choices, every item whole
and those that do not fit counted toward More details —
what each option does, More details, and the held choices, which lead every surface
whenever one waits, are all selected, ordered and trimmed by `gate-brief`. Relay them as they
stand; never re-select, re-order or re-word them.

## The preparation of an edition before a gate

An edition may prepare some kinds of gate before they are asked, for example by having the
session write material the person reads beside the question. It ships two files beside the
engine's modules in `scripts/lib/`: `gate-prepare.json`, an object whose `gate_kinds` lists the
kinds it prepares (`references/grammar.md` § 3.1), and `gate-prepare.mjs`, whose
`gatePrepare({state, node, check, at})` returns `{ok, lines, warnings, errors}`. An edition without
them prepares no gate, and nothing below happens.

The same preparation can run before a step closes. The object's `steps` lists those steps by node
id, in whatever workflow has one of that name; either key may be left out, never both. `at` tells
the module which it was called for, `gate` or `step`. What follows for a gate holds for a listed
step, with its closing patch in place of the question.

- **A brief that prints `prepare it: gate-prepare --state=<state> --node=<gate>, before the call
  below: do what it prints, then ask or request the gate` is run in that order**: run the call,
  do what it prints, then ask or request the gate with the brief's `ask it:` line. Such a brief
  never folds the gate's question in, even when asked in session: the `ask it:` call builds the
  question after the preparation, so what the edition prepared reaches it. The line is printed
  on every driver, and only for a gate that waits to be asked and whose declared kind the file
  lists: never for a gate the configuration continues or its guard skips, one already answered
  or requested, or `held-approval`.
- **A step's brief that prints `prepare it: gate-prepare --state=<state> --node=<step>, before the
  closing patch that completes the step: do what it prints, then write the patch`** has it run once
  the step's work is done, and only when the step completes: a step that fails, stops or is skipped
  is closed without it. The line stands above the `closing patch` line of a listed step that has
  not ended, so never on a `workflow:` or dispatched step, which its child's outcome closes.
- **Preparation decides nothing.** It never changes how a gate is classed or who may answer it,
  and the engine records nothing about it: what it writes stays in the
  run folder, the edition's to keep, and running it again is safe. A revise gives the gate a new
  attempt, and that attempt's brief prints the line again.
- **`--check`** asks the edition to check what the preparation left; a refusal names what to fix
  before the gate is asked.
- **`gate-prepare-failed`** means the edition's preparation failed: its module could not be
  loaded, threw, or answered no object. Unlike a `--check` refusal, it names nothing to fix
  first: nothing counts as prepared, and the gate is asked or requested as its brief says, with
  no preparation; a step is closed the same way. A broken edition never stops a gate or a step. The engine sets no time limit on the
  module; a preparation that never returns is the edition's to bound.
- **`gate-prepare-unavailable`** means this edition prepares no gate: ask or request the gate as
  its brief says.
- **`gate-prepare-not-frozen`, `gate-prepare-not-a-gate` and `gate-prepare-kind-unlisted`** mean
  the call named no gate the edition prepares: a state that is not a frozen run, a node the run
  did not record as a gate, a step the edition does not list, or a gate whose declared kind it does
  not list. **`gate-prepare-step-not-running`** means a listed step was named before it started or
  after it ended. The engine
  checks these before the edition's module sees the call; correct the arguments to the ones the
  brief printed, or ask or request the gate, or close the step, as its brief says.
- **`node-brief-gate-prepare-unreadable`** is a warning: the edition's list could not be read, or
  it lists kinds or steps with no `gate-prepare.mjs` beside it, and the gate is asked, or the step
  closed, with no preparation.

## The gate-brief forms

`gate-brief --state=<state> --node=<gate>` takes at most one form flag; with `--node` naming a
running node and `--patch-file`, it briefs that node's question set instead.

Every form reads the run and writes no state: its one write is the run's `display/next.json`,
the panel an editor extension draws above the question. With no form, the brief as text, within
1,600 characters — the trailing `rules:` line the verb adds sits outside that budget.

`--checkpoint` prints the **checkpoint**, the one structured object every other form projects
from, as JSON: `{version, kind, node, gate_kind?, header, ask, headline, progress, next, subject?, review,
closed, fixes, held?, decisions, risks, recommended, evidence?, more_artifacts?, options, approves, run,
truncated}` — `gate_kind` present only when the definition declares the gate's kind, `subject` present only when the gate approves a known output, `held` only when a
choice waits for approval, `more_artifacts` only when a gate whose definition picks its subject
has a file a driver needs past the review list (the delivery scope at `brief-approval`), `closed` the steps the gate closes (`{node, title, headline,
summary}`, with `skipped: true` on one a guard skipped, which never titles the panel),
`decisions` grouped by who settled them,
`risks` by tag (a `later` item with the `step` that settles it and its `step_title`, an `open` one with the `option` and `note` it named), and each option carrying its `outcome`, one sentence of what the answer leads to (the definition's `display.option_outcomes`, else the engine's own for the option's effect), and its `consequence`, the outcome followed by the closing step's reason on the option it recommended and, on a revise, how often the checkpoint has sent the run back (a continue that sets gate values
also its `sets` and `next`, a revise its `reruns`, `revision` and `suggestions`, a stop its
`keeps` and `not_run`).

`subject` is `{path, kind}`: the one output the gate asks to approve, read off the declared
output keys of the nodes it closes, never off a file name. The definition's `display.subjects`
names it first; otherwise the kinds decide, in precedence order — `delivery-scope` (key
`delivery_scope`), `report` (`report`), `brief` (`brief`), `specification` (`spec`), `plan`
(`plan`), `mockups` (`mockups`) — and the first a closing node declares with a literal path on
disk is the subject. An entry of `display.subjects` whose artifact key is none of those is of kind `report`. `path` is run-relative, in the form `review` uses, a folder ending in `/`. It leads
the review list; with a `display.subjects` pick, each other step of the stretch the gate needs
directly keeps its first entry after it, so `brief-approval` names the brief, then the screens.
Its step's headline is the *Done* line, and a reader meets an unknown kind with
a link to the path. Absent, no subject is named. The request carries it inside
`context.checkpoint` only.

**A gate asked from its directions lists more documents.** The step that wrote the directions leads
its review list, and each other step the gate needs directly keeps all its documents there, in one
of the list's three places. So `direction-approval` names the alternatives, the problem statement,
the personas and the scope, then the drawn directions.

**A review file's page is the one the engine drew.** Each document in `review` names its page
when one is on disk. The engine draws a declared document's page at every state write and
writes it only when its text changed, so a drawn page older than its markdown is no fault. A
page is marked stale, with a `companion-stale` warning, in two cases: one the engine does not
draw that is older than its markdown, and a drawn one that is older and no longer reads as the
draw gives it, which is what a draw that failed leaves behind (`references/writing-state.md` §
*A missing page*).

`gate_kind` is the kind of checkpoint the definition declares the gate to be, one of the
grammar's gate kinds (`references/grammar.md` § 3.1); the request carries it at its top level
too. **It is for routing and labels only**: the engine classes a gate from the policy and the
run, never from its kind, so a gate with any kind is classed as the same gate with none, and a
reader that decides who may answer treats the kind as the label it is. The closing checkpoint
`held-approval` is no gate of a definition and carries none.

**A gate after a step that asked decision areas with sketches names the sketches chosen.** The
step is one of any definition, a project's own included, whose `with:` names `decision_areas` and a
literal `sketches` folder. The gate's `review` list, and so the request's `context.artifacts` and
every `Review:` line, holds one entry per chosen sketch after the documents, labelled
`<area>: <alternative>` and outside the three-file cap: the alternative the step's `decision_areas`
records for the area, the page drawn for an approach asked for midway (named by its screen's title
in the mockup manifest, else by the step's own words), and every sketch of an area with no choice
yet. A chosen sketch whose screen names a phone version there is followed by that page, labelled
`<area>: <alternative> (phone)`. Sketches in one ASCII document share one entry. The folder they
were drawn in and its gallery are not listed, and a `subject` that is that folder is left out: it
holds the sketches nobody chose too. When the areas file does not load, the step recorded no areas,
no such page is on disk, or a later step the same gate closes drew into that folder, the list and
the subject stay as the steps registered them. So it is at the built-in product design's
`brief-approval`, which closes its rule step and the final screens drawn after it.

`--json` returns the in-session picker projected from it: `{ok, picker, question, header,
options[{id, label, description, recommended}], details, more_details, errors,
warnings}`. The recommended option comes first, its label already marked `(Recommended)`. Both
profiles' question is the glance followed by the ask. The `rich` profile's, held to 1,800
characters, is what Claude Code asks with: it shows no option preview, so each option's
`description` says what choosing it does, the recommended one's reason included, and no option
carries a `preview`. The `plain` profile's header is the gate's own title,
and its option labels carry their consequence; it also returns `form`, right after
`picker` — `{message, requestedSchema}`, that question and those options as the arguments of a
message-and-form question tool, one property `decision` whose value is the chosen id. Both end with the More details
option — `{id: "more-details", details: true}`, never an answer — while the tool has a slot
free (`details: "option"`); otherwise the question ends `Type "details" for the full brief.`
(`details: "typed"`). `more_details` is the full brief. A revise option adds `note: true`,
`reruns`, `revision`, `suggestions[{label, description, note, recommended}]` — none of them
recommended — and `note_question`, the note question built for the profile: `{header,
question, multi_select, options}`, its `options` empty when there are fewer than two
suggestions, its question then asking for the note typed.

`--ask` prints the `plain` profile's `form` alone, as JSON — the arguments of a message-and-form
question tool's call and nothing else, so the JSON is the whole call; the Copilot build prints
it below the brief's `question:` line and a blank line. With `--note=<revise
option>` it prints that revise's note question the same way, one property `note`: an array of
the suggestions, each its note as value and title, or text when there are fewer than two.
`--details` stands alone: it prints `more_details` as plain text, writes no `.ask.json` and
retires no note (`--ask --details` prints the same text). `--note` goes only with `--ask`.
<!-- rich-picker -->
Under the `rich` profile `--ask` prints the call of a question tool that shows a description
under each option and no preview: the `question:` line, one `answer "<label>":` line an option — the write that
records a continue or a stop, its patch whole, the call that prints a revise's note question,
More details as never recorded — a blank line, then `{questions: [{question, header, multiSelect,
options[{label, description}]}]}` and nothing else, with no `.ask.json`. Its
`--note=<revise option>` prints that revise's note question: the same shape, multi-select,
under one `note "<label>":` line for the note each suggestion sends; or, with fewer than two
suggestions, the question as words under a `question:` line that says to send them as a
message, since that tool lists two options at the least. Either way a `send it:` line gives the
`gate-revise` call the note goes in.
<!-- /rich-picker -->
<!-- codex
On a Codex build the `plain` profile's `form` is the call of Codex's question tool,
`request_user_input` — `{questions: [{id, header, question, options[{label, description}]}]}`,
one question `decision`, its header within 12 characters, two or three of the gate's own
options with the recommended one first and marked, the rest named in the question, and no More
details option, which the question's last line asks for through None of the above's note — and
`labels` beside it, the label map: each label, its mark dropped, to the option id it stands for.
`--ask` writes the map to `.ask.labels.json` before the record, and prints the call below the
`question:` line and one `answer "<label>":` line an option, as the `rich` profile's do, then
one for None of the above. `--note=<revise option>` prints a single choice of up to three
suggestions, question `note`, under one `note "<label>":` line each, the None of the above line
and the `send it:` line; with fewer than two it prints the question as words, as the `rich`
profile does, and records nothing. `--patch-file` prints the set's call, a multi-select split
into one yes-or-no question per option, then the `typed:` line for a free-text question the node
names beside the set; a page of more than three questions is refused (`gate-brief-page-oversized`).
-->
<!-- agy
On the Antigravity CLI the `plain` profile's `form` is the call of its question tool,
`ask_question` — `{questions: [{question, options, is_multi_select}]}`, one question with
`is_multi_select` false, its text the glance, the ask and how to ask for the brief, then a line
`- <label>: <description>` per option that has a description, since an option is a plain label
and carries none, and its options the gate's own, the recommended one first and marked, More
details last — and `labels` beside it, the label map: each label, its mark dropped, to the
option id it stands for. `--ask` writes the map to `.ask.labels.json` before the record, and
prints the call below the `question:` line and one `answer "<label>":` line an option, as the
`rich` profile's do, then one for Write-in and one for User Skipped. `--note=<revise option>`
prints one multi-select question of the suggestions, two to four, question `note`, under one
`note "<label>":` line each and the `send it:` line; with fewer than two it prints the question
as words, as the `rich` profile does, and records nothing. `--patch-file` prints the set's
call, one question to an entry with a multi-select asked as one and no page limit, then the
`typed:` line for a free-text question the node names beside the set.
-->
<!-- opencode
On an opencode build the `plain` profile's `form` is the call of opencode's `question` tool —
`{questions: [{header, question, options[{label, description}], multiple}]}`, one question,
its header within 12 characters, the gate's options with the recommended one first and its label
ending `(Recommended)`, each title split into its label and its description, and More details
last — and `labels` beside it, the label map: each label, its mark dropped, to the option id it
stands for. opencode offers a typed answer on every question itself, so no option is Other.
`--ask` writes the map to `.ask.labels.json` before the record, a list in call order with one
entry per question, and prints the call below the `question:` line and the lines saying what
each answer records. `--note=<revise option>` prints that revise's note question the same way.
`--patch-file` prints the set's call, a multi-select one question with `multiple: true`, then
the `typed:` line for a free-text question the node names beside the set.
-->
With
`--patch-file` and a running node, the node's question
set as one call — a property per question, keyed by its id and titled by its header, its
description the question, why it is asked, a line per described option and the recommendation,
its choices the options by id and label, the recommended one marked, the set's default as the
default; a multi-select is an array — and the patch file is deleted once printed. No driver is
needed for that: it is asked in session.

`--request` prints the whole driven gate request as JSON: `{node, kind, question, context:
{summary, artifacts, checkpoint}, options, multi_select}` — a driver may add `asked_text` to `context`, the
question with every open point whole, for the record and never shown — `artifacts` the review list's paths
followed by the checkpoint's `more_artifacts`, files a driver gets that the `Review:` line a person
reads does not name — then `evidence` — the files the
recommendation rests on, repository-relative: every file the closing nodes registered that is on
disk, logs left out, at most ten, the checkpoint carrying the same list; absent when there is
none — then `ceiling`, the run's autonomy ceiling (`approve`, `advice` or `decide`), present only
when the run has one, and ending with `triage` when the applied
policy classes the gate and its hash is the run's `policy_hash` (its `family` the one applied,
its `proposed` the one a closing step's `gate_family` named), each revise suggestion as
`{label, note, recommended}`; with `--reask=<revise option>` its question opens with a sentence
saying that option needs a note, every option still offered — the request a driven revise that
came without its note is asked again with (*Revising at a gate*), never beside `--patch-file`.
`--oneline` is that request's summary: the closing text alone, ending at a whole sentence within the same budget.

**Open product choices.** A choice a step marked in its document and nobody has answered
(`references/node-summaries.md` § *Open product choices*) is read from the steps the checkpoint
closes, never from a document. The checkpoint lists it first under `risks.open` with its `ways` and
`choice`, and the picks given there under `picks`. **An open point with `choice` and `ways` needs an
answer; any other open point is a note**, and nothing waits on it. The request adds, only while a choice
is open, `choices`, `{choice, question, ways, leaning?, node, explanation?}` in the order raised. Ways are
never among `options`, which stay the checkpoint's own, none recommended while a choice is open.
`--choices` says how the choice is asked, with `--ask`, `--json`, `--checkpoint` or `--request`
(`gate-request` takes it too): `ask` asks it even beside a recommended stop, `past` asks the
checkpoint itself with every choice unanswered and nothing recommended, and `explained` is `ask`
with the explanation the patch file holds, which is deleted once printed — `explanation` for
the choice asked first in session, `explanations`, a map from a choice's name to its text, under
a driver. An explanation too long for the question in session is shortened there, and an
`explanation-shortened` warning says how much is shown: write a shorter one and run the call again.
With no unanswered choice the flag does nothing, and without it the rule decides:
nothing is recommended while a choice is open, unless a `stop` risk recommends the stop. A session
never skips a question the engine owes and never records picks for the person: only the person's
answer, or a driver's, settles a choice. A
checkpoint whose choices a driver has answered is refused `gate-brief-not-askable` until a write has
recorded that answer: run the re-validation write with `--next`, and do what it prints.

With a question set (`references/in-node-questions.md` § *In-node questions*), `--checkpoint`
prints a `kind: question` checkpoint and `--request` a `kind: question` request whose question
and options repeat the first question's, with every question under `questions`, each folded to
one line with no `"` and carrying its checked `evidence` and `cites` when it names any (the
top level repeats the first question's); the patch file is read and kept, for the request to be written
over it.

`--node=held-approval` briefs the run's closing checkpoint, in every form
(`references/in-node-questions.md` § *When the policy classes a question*). When the asking node recorded `asking` (`references/in-node-questions.md` § *When the
policy classes a question*), a question set's `--checkpoint` and `--request` carry only those
questions.

## Terminal mode — asked and answered in one turn

1. **Asks it in session** with `AskUserQuestion`, from the call `gate-brief --ask` prints. **What you
   write before it is one lead-in line at most** ("The specification is ready."), never a brief
   of your own. The picker carries everything the user needs: the ask, the glance, what each
   option does, and the full brief one More details away. A second brief written above it only
   repeats what the user is about to read.

<!-- rich-picker -->
   **The printed block is the call.** `gate-brief --ask` under the `rich` profile prints the
   question tool's arguments and nothing else: one question, its header, and the options in
   order — the recommended one first, already reading `(Recommended)` — each with its `label`
   and its `description`. **Pass the JSON as the arguments, unchanged, the question and every
   description whole**: pick nothing out of it, add no `preview`, and never reword, shorten or
   drop any of it. The question is the brief the person decides from — the glance, then the
   ask, within what the tool draws — and each description says what choosing that option
   does. Nothing the person needs may rest on text written before the call: it is not always
   drawn before the question. The `answer "<label>":` lines above the block say what each
   answer means: the write that records it, to send as printed, the call that prints a
   revise's note question, and that More details is never recorded.

   > **SELF-CHECK before the `AskUserQuestion` call** (the gate SELF-CHECK): are the arguments
   > exactly the JSON printed — the question and every description whole, no preview added? Is
   > what you wrote before it one line at most? If you rebuilt, shortened, reworded or dropped
   > any of it, STOP and pass the JSON as given. Then ask.
<!-- /rich-picker -->
<!-- copilot
   The question tool takes a message and a form, and `gate-brief --ask` prints its call as
   JSON, below a `question:` line: the JSON is the call's arguments, whole — the question
   whole as the `message`, and one property, `decision`, whose choices are the options in
   order, each option's id as the value and its label as the title, the recommended one first,
   reading `(Recommended)`, and the default, More details last. With no default, as where the
   answer decides what the product does, "No answer yet" stands before them, its value empty:
   that is nobody's answer, so record nothing and run `ask again:`. **Pass the JSON as the
   arguments, unchanged, its `requestedSchema` with `type` and `required` included.** There is
   nothing else to build it from: never run `gate-brief --json` for a gate
   asked in session, never turn the choices into a bare list of ids, never drop More details,
   and never reword, shorten or move the message. Read the whole output, never through `head`,
   `tail` or a script that picks fields out of it. A revise's note is asked after the revise is
   chosen (*Revising at a gate*), never as a field beside the choice. The message's last line
   is the ask, so the ask stays on screen while the user decides. The engine also keeps the call
   it printed beside the run's state, and this host's hook hands it to the question tool in
   place of the arguments you send, once and only while it is fresh; that is a safety net, not
   a reason to send less — a question asked again without a new `--ask` is shown as you wrote it.

   > **SELF-CHECK before the `AskUserQuestion` call** (the gate SELF-CHECK): are the arguments
   > exactly the JSON `--ask` printed — every choice with its title, `(Recommended)` on one, More
   > details last? Is what you wrote before it one line at most? If you rebuilt, shortened,
   > reworded or added to it, STOP and pass the JSON as given. Then ask.
-->
<!-- codex
   The question tool is `request_user_input`, and `gate-brief --ask` prints its call as JSON,
   below a `question:` line and the `answer` lines: `{questions: [{id, header, question,
   options: [{label, description}]}]}`, one question with the id `decision`, a header of 12
   characters or fewer, the question whole — the glance, the ask, then how to ask for the brief —
   and two or three of the gate's own options, the recommended one first, its label ending
   `(Recommended)`. **Pass the JSON as the arguments, unchanged.** A session that
   does not list the tool has it among its deferred tools, as `message_user__request_user_input`:
   search for it and ask with it. With neither there, never ask with `request_user_input_async`,
   which does not wait for an answer: write the printed question as plain text in your message,
   whole, then each option on a line of its own with its label and description as printed, and
   end the turn. The person's next message is the answer, never a default you pick: record the
   option it names with the write its `answer` line prints, on your word, since the hooks leave no
   note of a typed answer. One
   call holds three questions at most and a question three options of its own: an option past
   three is named in the
   question, and Codex adds None of the above, with a note, itself, so never add Other or More
   details. The tool returns the label chosen; its `answer` line says what to record. A None of
   the above note is the person's own words: "details" is More details, an option's name is that
   option. The engine keeps the call beside the run's state with its label map, and this host's
   hook hands the call over and records who answered from the map; that is a safety net, not a
   reason to send less.

   **When nobody answers.** The tool is refused while Codex's question picker is off (`init`
   offers to turn it on). A refused call, an empty result (outcome `host`: nobody answered) and
   None of the above with no note (outcome `none`) are never an answer, and a note saying so
   refuses whatever you would record. **An empty result never counts as an answer.** So ask again
   through the engine first: run the brief's `ask again:` call (an in-node set's or an area's
   own `--ask` call, which have no `ask again:` line), which prints the question again, records
   it afresh and retires the note. Then ask it as plain text in your message, the question and
   each option on a line of its own, and end the turn: no other tool asks it. The person types
   the answer in the next turn, and that reply is the answer, taken on your word: record the
   option it names. A
   split multi-select whose page came back `none` or `host`, or whose first page was refused, is
   asked again whole from its first page (`references/in-node-questions.md` § *In-node
   questions*).

   > **SELF-CHECK before the `request_user_input` call** (the gate SELF-CHECK): are the arguments
   > exactly the JSON `--ask` printed — three options at most, `(Recommended)` on one, no Other
   > and no More details? Is what you wrote before it one line at most? If you rebuilt,
   > shortened, reworded or added to it, STOP and pass the JSON as given. Then ask.
-->
<!-- agy
   The question tool is `ask_question`, and `gate-brief --ask` prints its call as JSON, below a
   `question:` line and the `answer` lines: `{questions: [{question, options, is_multi_select}]}`,
   one question with `is_multi_select` false, its text the question whole — the glance, the ask,
   then how to ask for the brief — and a line `- <label>: <description>` per option that has a
   description, and its options the gate's own as plain labels, the recommended one first, its
   label ending `(Recommended)`, More details last. **Pass the JSON as the arguments,
   unchanged.** The CLI adds Write-in itself, so never add Other. The tool returns the label
   chosen, or the person's own Write-in words; its `answer` line says what to record. Write-in
   words of "details" are More details, and words naming an option are that option. The engine
   keeps the call beside the run's state with its label map, and this host's hook hands the call
   over and records who answered from the map; that is a safety net, not a reason to send less.

   **When nobody answers.** An answer of `User Skipped`, an empty result and a call that
   returns nothing are never an answer, and a note saying so refuses whatever you would record.
   So ask again through the engine: run the brief's `ask again:` call (an in-node set's or an
   area's own `--ask` call, which have no `ask again:` line), which prints the question again,
   records it afresh and retires the note, then ask what it prints. In print mode nobody can
   answer: stop and tell the person to continue in an interactive session.

   > **SELF-CHECK before the `ask_question` call** (the gate SELF-CHECK): are the arguments
   > exactly the JSON `--ask` printed — `(Recommended)` on one, More details last, no Other? Is
   > what you wrote before it one line at most? If you rebuilt, shortened, reworded or added to
   > it, STOP and pass the JSON as given. Then ask.
-->
<!-- opencode
   The question tool is opencode's `question` tool, and `gate-brief --ask` prints its call as
   JSON, below a `question:` line and the lines saying what each answer records: `{questions:
   [{header, question, options: [{label, description}], multiple}]}`, one question, a header of
   12 characters or fewer, the question whole — the glance, then the ask — and the gate's
   options, the recommended one first, its label ending `(Recommended)`, More details last.
   **Pass the JSON as the arguments, unchanged.** opencode offers a typed answer on every
   question itself, so never add Other. The tool returns the label chosen, and the line for that
   label says what to record. A typed answer is the person's own words: "details" is More
   details, an option's name is that option. The engine keeps the call beside the run's state
   with its label map, and this host's plugin hands the call over and records who answered from
   the map; that is a safety net, not a reason to send less.

   **When nobody answers.** A dismissed question, an empty answer and one shown as Unanswered
   (outcome `none`) are never an answer, and a note saying so refuses whatever you would record. **An empty answer never
   counts as an answer.** So ask again through the engine first: run the brief's `ask again:`
   call (an in-node set's or an area's own `--ask` call, which have no `ask again:` line), which
   prints the question again, records it afresh and retires the note. Then ask it as plain text
   in your message, the question and each option on a line of its own, and end the turn: no
   other tool asks it. The person types the answer in the next turn, and that reply is the
   answer, taken on your word: record the option it names.

   > **SELF-CHECK before the `question` tool call** (the gate SELF-CHECK): are the arguments
   > exactly the JSON `--ask` printed — every option with its label, `(Recommended)` on one, More
   > details last, no Other? Is what you wrote before it one line at most? If you rebuilt,
   > shortened, reworded or added to it, STOP and pass the JSON as given. Then ask.
-->

   Where the picker has no header or no description, leave them out; the labels still carry the
   choice. The recorded answer is the chosen option's `id`, never its label. **The
   `more-details` option is never recorded**: it is the More details request (`references/in-node-questions.md` § *In-node
   questions*), and the writer refuses it as an answer.
<!-- claude-code -->
   **The brief prints the question.** A due gate's brief ends with the question, that call,
   below its `question:`, `answer`, `ask again:` and `details:` lines: pass it to the question
   tool whole, as printed, never rebuilt. After a brief that printed a question, make no other
   call that prints one — another brief, `gate-brief --ask` or `--json` — before asking it. Run
   `ask again:` only to ask again, and an `ask it:` call by hand only when the brief printed an
   `ask it:` line instead of the question. More details is the `details:` call: it prints this
   gate asked again, the full brief as its question, with what each answer means above the call.
   Pass that call to the question tool whole, in place of the gate's, with nothing written before
   it; never write the brief out yourself, and never shorten or rebuild either question. When the
   brief did not fit, the question closes on a line naming the file that holds the rest, and a
   `left out:` line above the call says so: that line is part of the question, passed as printed,
   and what it names stays in the file. A typed "details" is the same request.
   A product choice still open is asked first: the brief prints that question in place of the
   checkpoint's, and each answer line says what to record.
<!-- /claude-code -->
<!-- copilot
   **The brief prints the question.** A due gate's brief ends with the question, the `--ask`
   call, below its `question:`, `ask again:` and `details:` lines: pass it to the question tool
   whole, as printed — its `requestedSchema` with `type` and `required` included — never
   rebuilt. After a brief that printed a question, make no other call that
   prints one — another brief, `gate-brief --ask` or `--json` — before asking it: such a call
   overwrites `.ask.json` and retires the answer note. Run the question call by hand only after
   the details print, after a revise's note (`--ask --note`), and when the brief printed an
   `ask it:` line instead of the question. More details is the `details:` call: write its output
   out as your message, as given, then run `ask again:` and ask what it prints, in the same
   turn. A typed "details" is the same request.
   A product choice still open is asked first: the brief prints that question in place of the
   checkpoint's, and each answer line says what to record.
-->
<!-- codex
   **The brief prints the question.** A due gate's brief ends with the question, the `--ask`
   call, below its `question:`, `ask again:` and `details:` lines: pass it to
   `request_user_input` whole, as printed, never rebuilt. After a brief that printed a
   question, make no other call that prints one — another brief, `gate-brief --ask` or
   `--json` — before asking it: such a call overwrites `.ask.json` and retires the answer
   note. Run the question call by hand only after the details print, after a revise's note
   (`--ask --note`), and when the brief printed an `ask it:` line instead of the question.
   More details is the `details:` call: write its output out as your message, as given, then
   run `ask again:` and ask what it prints, in the same turn. A typed "details" is the same
   request.
   A product choice still open is asked first: the brief prints that question in place of the
   checkpoint's, and each answer line says what to record.
-->
<!-- agy
   **The brief prints the question.** A due gate's brief ends with the question, the `--ask`
   call, below its `question:`, `ask again:` and `details:` lines: pass it to `ask_question`
   whole, as printed, never rebuilt. After a brief that printed a question, make no other call
   that prints one — another brief, `gate-brief --ask` or `--json` — before asking it: such a
   call overwrites `.ask.json` and retires the answer note. Run the question call by hand only
   after the details print, after a revise's note (`--ask --note`), and when the brief printed
   an `ask it:` line instead of the question. More details is the `details:` call: write its
   output out as your message, as given, then run `ask again:` and ask what it prints, in the
   same turn. A typed "details" is the same request.
   A product choice still open is asked first: the brief prints that question in place of the
   checkpoint's, and each answer line says what to record.
-->
<!-- opencode
   **The brief prints the question.** A due gate's brief ends with the question, the `--ask`
   call, below its `question:`, `ask again:` and `details:` lines: pass it to the `question`
   tool whole, as printed, never rebuilt. After a brief that printed a question, make no other
   call that prints one — another brief, `gate-brief --ask` or `--json` — before asking it:
   such a call overwrites `.ask.json` and retires the answer note. Run the question call by
   hand only after the details print, after a revise's note (`--ask --note`), and when the
   brief printed an `ask it:` line instead of the question. More details is the `details:`
   call: write its output out as your message, as given, then run `ask again:` and ask what it
   prints, in the same turn. A typed "details" is the same request.
   A product choice still open is asked first: the brief prints that question in place of the
   checkpoint's, and each answer line says what to record.
-->
   **A choice asked first.** The question asks the choice under the header `Choice`: its ways, then
   Ask me first and Go on without choosing, none recommended; the checkpoint itself is asked once
   every choice is answered or gone past. Each answer line says what to record. A way is
   recorded through `write-state --next` as `{"choice": "<name>", "way": "<way id>"}` under the
   checkpoint's `decisions` with no status, or with `words` in place of `way` for a person's own
   words. Ask me first is never recorded: write `{"explanation": "<what each way changes and for
   whom>"}` to the patch file — say which way the step leans to and why, or what is missing to
   lean to one, when the choice says so, and recommend none of your own, then run the ask call
   with `--choices=explained --patch-file=<patch file>` and ask what it prints; after an
   `explanation-shortened` warning, write a shorter one first. Go on without choosing is the checkpoint's own continue when the
   checkpoint has one way on and it takes no mark; otherwise its line says to run the ask call with
   `--choices=past`. Going past records each unanswered choice as left
   open: a later step that needs it asks under its name. Whatever is not listed is named in
   the question, and a typed answer that is none of the options answers the choice in the
   person's words, all of them, also when they open with a way and ask for more. After a pick the write
   prints `chosen:`, `correct:`, `words:`, `check:`, `rebuild:`,
   `recommend:`, `reply:` and `then:` lines: do what each says, as printed, before the next question.

   When the question comes with no options — the definition changed and no longer holds the
   gate — ask with the gate's own option ids, and More details after them.
2. **Records the answer** as one item of `node_summaries.<gate>.decisions`, `{option: <the chosen id>}`,
   and marks the node `completed`, in one write:
   `{"nodes": {"<gate>": {"status": "completed"}}, "node_summaries": {"<gate>": {"decisions": [{"option": "<the chosen id>"}]}}}`.
   That is the one shape and the one place of a gate answer: never a
   flat `answer:` on the summary, which the writer folds into this item anyway, and never on the gate's entry under `nodes`,
   where no reader looks — the writer refuses an answer sent there (`state-summary-item-invalid`), since the gate would
   complete with no answer and the values its answer sets would not be recorded. The writer adds
   the option's label as the gate showed it as `decision` (a bare "Continue" completed with
   where it leads, a stop under a parent scoped to it), `by: operator`, and the person's name as `answered_by`
   with `via` `dispatch` in a dispatched run, `cockpit` under a cockpit driving its run directly, `terminal` otherwise. When the chosen continue sets gate values, the writer records them on
   the gate's entry in the same write; a `values` sent for a gate is refused
   `state-gate-values-sent`. A revise option — its `note` is `true` — is
   recorded by `gate-revise` instead, after its note is asked at once (*Revising at a gate*). The option is one of the gate's own ids, spelled as
   the gate spells it. The writer refuses any other with `state-gate-option-unknown`.

   **"I accept the risk that …", typed at the checkpoint, answers that risk and not the gate.** Record it on the step
   whose list holds the risk, as one item of its `decisions`:
   `{decision: <what it settles>, by: operator, question_id: "<step>-typed-<a word>", question: <the gate's question>, answer: <the person's whole sentence>}`.
   The sentence goes in `answer` word for word, never in yours, and `question` is the one the gate showed, line for
   line. The write closes the risk when all three hold:
   - that question listed it in the words it still has;
   - nobody has said a graver harm of it since the person read it;
   - the sentence says "I accept the risk that", then all the risk's own words in order, and at most "list it". Only what
     a bracket holds may be left out, and not where it opens with a word such as "or" or "not".

   Any other word leaves the risk as it is, and a `note:` prints the question to ask, once, where the sentence may mean
   a risk with a mark. Ask it as printed, unless the person asked for something else about the risk, and then do that.
   Nothing printed, and unclear which risk they mean: ask them. Then run `ask again:`, since the checkpoint still waits
   for its own answer. "I do not accept the risk that …", recorded the same way at any time, opens that accepted risk again.

   Record the sentence before the checkpoint's own answer. Written after it, the sentence accepts nothing: a `note:`
   says so once and prints the question to ask. A sentence typed in place of an option at a step's own question about a
   risk is recorded as that question's answer, and read by the same rule against the risks that question holds.

   Under a driver the same item, with the person as its `actor` and the request's `context.asked_text` as its `question`,
   is recorded before `gate-answer`. That call then marks each open point the text held as read by the person, unless
   the answer carries `unread: true`.
3. **Writes no `gate_pending` and no gate request file.** The pending marker is only ever
   written as the one-line null form.

Terminal mode is exactly this and nothing more: no request file is written, no
`GATE-PENDING` line is printed, and `gate_pending` never holds anything but the literal
`null`, since nothing is awaited across turns. A request file without a marker would be a
gate nothing enforces.

**A pending gate in another run can still stop this one.** Where pending gates are enforced,
a write may be refused naming a different, abandoned run. The operator clears it by
**answering** it (resuming that run) or **removing** it (deleting the dead task directory, or
its request file and pending marker). Do neither on the operator's behalf: report the
offending path and let the operator choose.

## A gate answered with a mark

A gate whose continue takes a mark (`marks: direction`, `references/grammar.md` § 6) is asked
from its directions: `gate-brief` lists one row a direction in place of the bare continue, and its
request carries the declared `directions` block — the drawn version, its gallery, the option ids
by role and the directions. A direction row's answer line records the gate `completed` with one
decision, the marking option and its `mark` (`version`, `direction`); the `more` and clickable
rows go through `gate-revise` with the note their line gives, and no note is asked; one
`answer typed:` line says how words typed in place of a row are read. A person's answer is
recorded by the writer's provenance, never by a key of the mark.

**The engine never answers this gate.** No list passes it by itself and no default stands for it:
the mark is a person's choice. Under a driver the request waits for the driver's answer; a person
the driver names may give it, and that is the driver's own answer at the gate, folded as any other.
At the revise ceiling the request's roles hold the mark alone and the picker closes on the
ceiling line: a direction or the stop is all that is left.

## A gate the project config continues

A project lists gates under `workflows.<name>.auto_continue` in `.maister/config.yml`; the
freeze records them in `orchestrator.options.workflow_config`. A gate with one plain continue
takes it. A gate with several continues, each setting the gate's values, takes the one a step
it closes names under `recommends`, and is asked when no step names one: the engine's own
fallback, the continue that turns on the most steps, never counts. The freeze ignores, with a
warning, a gate whose continue takes a mark, which only a person or a driver gives, and a gate
the definition lists under `always_ask`: no list ever passes either. A definition may list
gates of its own under `auto_continue` (development lists `implementation-approval`), and
under `driven_auto_continue` gates it passes only under a driver that suspends (`cockpit` or
`dispatch`): the freeze adds them, under `by_default` too, unless the project's
`workflows.<name>.ask` names them. An `ask` entry naming a gate of `driven_auto_continue` draws
no warning in a terminal run, which asks that gate already; under a driver it keeps the gate
asked. A step that directly closes a gate the run froze to pass by itself reads
`passes by itself: <gate>` in its brief: the gate was frozen to pass, not that it will. Such a gate takes
the same path, recorded `by: workflow`, its headline the reason ("Implementation approved: it
ended clean"), and the reason it gives when it is asked after all opens "The workflow would continue by itself". At such a gate, once it is due,
`node-brief` records that continue itself, `by: config` with the line as the gate's headline
(for a gate with several continues the line names the one taken: "The scope checkpoint passed
by itself: <its label>, recommended with nothing open"), and prints `decided:`, one `say:` line and the next node in place of
`ask it:`. Write what that line gives to the person, copied as printed, as text before the next tool
call, then go on to the next node: nobody was asked, so this is where the person learns the gate was
taken. It holds the reason and, when the closed steps left files to open, the `Review:` files the
question would have named. Write nothing to the state for the gate. It does so under every driver, and
no gate request is written.

The gate is asked as usual, one `say:` line naming why above its question (`ask it:` where the question is not printed), written to the person the same way, when its brief
recommends a revise or a stop, a step it closes left the choice to the person (`recommends` with no
option), recorded a stop risk, left a risk `open` or took an answer by default with nobody asked,
or a choice is held for approval: config never stands for a person. A gate with several
continues is asked too when no step it closes recommended one of them. Where the stretch holds the
step that runs the implementation plan, a plan step left unticked or skipped, or a plan that cannot
be read, asks it too. A gate its guard skips keeps the usual skip.
Only the engine records `by: config` and `by: workflow`; the writer refuses either anywhere else,
and each at a gate the other source continues (`state-config-decision-invalid`).
Once the gate is continued, `gate-brief` and `gate-request` refuse it in every form,
`gate-brief-already-answered`, with the line and the node due next — as they refuse any gate
already answered — and the writer refuses a decision or a status change over the config's
(`state-gate-config-continued`): show the line and go on.

## Driver-suspended mode — the write order

With `driver.kind` `cockpit` or `dispatch` the engine does not ask. It suspends, in this
order, and the order is the contract:

1. **Every dispatch envelope, ledger and outbox write for the current ready set completes
   first**, before the request file exists and the pending marker is set.
2. `workflow.mjs gate-request --state=<state>` writes `gates/<node>.request.yml` through a
   temp file and a rename, regenerates `gates/index.yml`, and then sets
   `orchestrator.gate_pending` to `{node, request, since}` (plus the optional
   `asked_by_session`, below) **and** the node's `status` to
   `suspended` through the state writer — one invocation, three writes, in that order. **Call it
   with `--node=<gate>`: it builds the request exactly as `gate-brief --request` prints it**; a
   refusal of that brief is handled as above. The one exception is a gate refused
   `gate-brief-no-graph` (above): its request is sent as JSON, by here-string or in the patch file.
   **There is no second call here**: the run is pending once the request file lands; from then
   a host may deny the engine's shell calls.
   **When `gate-request` answers `gate-request-unavailable`, this edition carries no gate
   module and the run cannot suspend:** stop with `RUN-FAILED: gate-request-unavailable` —
   never ask in session and never take a default answer.
3. `GATE-PENDING: <node>`, the line `gate-request` prints last, is the turn's **last** line.
4. The turn ends. Nothing polls or waits, and no session is left idle.

**A running node suspends on a question set the same way** (`references/in-node-questions.md` § *In-node questions*): the node
writes its set to the patch file, and `gate-request --node=<node> --patch-file=<the patch file>`
builds the `kind: question` request from it and suspends the node on it, as a gate is.

**Step 1 is the whole mechanism.** While a gate is pending, only the files the answer is
recorded into can be written, so every write the run needs happens before step 2; another
run's write can be held back too (the cross-run case above). The run is
suspended the moment step 2's marker publishes. **The commit point is `gate_pending` back to
`null`, and that is written on resume, not here.**

**A sub-run suspends on the same shape**: the child freeze (W2) and the parent's record of the
link (W3) both complete **before** the write that projects the dashboard and the
`WAITING-SUBRUN` line (`references/sub-runs.md` § *Walk one* and § *Walk two* carry both).

**The `gate-request` verb** derives everything from `--state` and builds the request (*The request and the session that asked*); readers that do not know the marker's `asked_by_session` ignore it. Its own refusals —
`gate-request-unavailable`, `gate-request-invalid`, `gate-request-exists`, `gate-request-pending`,
`gate-unwritable` and `gate-temp-exists` — each have a row in `references/writing-state.md`
§ *When a write is refused*, which says what it means and what to do; print one with
` § <the code>` after that section. The verb may also return any refusal
`write-state` names, verbatim.

**A refusal leaves the run unsuspended.** If anything after the request file refuses, the
request file this call published is removed and the index regenerated without it, so the same
call can be re-issued. A re-issue that finds its own identical, still-unanswered request file,
as a kill in that window leaves it, adopts it and finishes the marker. A file that is
answered, or that spells a different question, still refuses.

## Driver-suspended mode — resume

A driver resumes a run with a first line in one of five shapes — `GATE-ANSWER`, `RE-DRIVE`,
`STEER`, `RESUME` or `SUB-RUN-DONE` — and **all five end with `at=<timestamp>`**. That stamp is the turn's
measured time and the only one the engine has: never read a clock of your own or reuse an
earlier turn's time. Record it as the `at` of the decision the turn writes, on a re-drive and a
steer as on an answer. A line in one of the five shapes with no `at=` is below the
contract: tooling emits these lines, so it is a defect, not a person: print
`RUN-FAILED: prompt-line-unstamped`, write nothing, and leave the run where it was. A first line
in none of the five shapes is a person's: it gets a report of where the run stands and writes nothing
(*A first line from a person*, below).

**None of the five carries the run's inputs.** A resumed driver reads those off
`orchestrator.options.inputs`, which the freeze wrote (engine Step 4); never re-derive one from
the line, the directory name or a task description.

**The fifth shape wakes a parent whose sub-run has ended**, and its grammar is total:

```
SUB-RUN-DONE run=<parent-run> node=<node> child=<child-run> status=<completed|failed|stopped> at=<ts>
```

Every field is required, appears exactly once, and the order is fixed with **`at=` last**; a sixth
field is a malformed line. `run=` and `child=` carry an opaque run token, `\S+` — a
task-directory basename or a daemon's colon address — so **the match rule is to compare the
token's last colon-separated segment** against the run's task-directory basename and against
the node's recorded `values.run_id`; a token with no colon is its own last segment.

A malformed line, a `run=` or `node=` that is not this run's, or a `child=` that is not the
recorded one, all print `SUB-RUN-INVALID: <reason>` and write nothing — the reason names the faulty
field in its own spelling (`references/sub-runs.md` § *The SUB-RUN-INVALID reason vocabulary*); a `node=` that is no longer
`waiting` prints `SUB-RUN-ALREADY-DONE` and writes nothing. A missing `at=` falls to the rule
above.

**The disk wins, always.** `status=` is a hint about why the parent was woken; the child's
`task.status` is the outcome, and the line is ignored when they disagree.
A parent woken `completed` by a child still running stays waiting; a parent woken `failed` by a
child that completed completes. A re-drive carrying no `SUB-RUN-DONE` reaches the same
waiting node and takes the same path. That path is one call, `subrun-handoff` with `--node` and
the line's `--at` (`references/sub-runs.md` § *The hand-off verb*): it reads
the child, adopts it and starts the next child, or says the node still waits.

While the gate is pending a host may deny the engine's shell calls but `gate-answer`, so the decision
is recorded by that one call, `gate-answer --state=<state> --node=<node> --answer-file=<the answer file>`,
on the files this step names and no others, then re-validated through the writer. Never edit the request file or the
state by hand. **When it answers `gate-answer-unavailable`,** stop with
`RUN-FAILED: gate-answer-unavailable` and never take a default answer.

1. Read the request file and the state with read-only tools; those are answered before any
   state is read.
2. Validate the answer against the request's own option ids. Not one of them → print
   `GATE-INVALID: <reason>`, write nothing, stay suspended. So is the `directions.roles.mark`
   option with no `mark` block beside it: the reason names the missing mark.
3. `gate_pending` already `null` → print `GATE-ALREADY-ANSWERED`, write nothing. A gate is
   answered once. Still set, and the line's option differs from an `answer` block already in the
   request or from the answer file the fold copies → print `GATE-INVALID: <reason>`, naming both,
   write nothing, stay suspended. A line never overrides what is written.
4. Otherwise run `gate-answer`. It records, **in this order**: the `answer:` block in `gates/<node>.request.yml`,
   **in place of its `answer: null` line**, never beside it — the answer file's `answer` block
   copied whole, **less `grants`**, a stray key from an older driver — then `node_summaries.<node>`, its answer flat (`answer: "<option id>"`), never that block, and the node's `status: completed`, then
   **`gate_pending: null` last** — clearing the marker first would end the suspension before
   the decision was recorded. Every text value in the summary is double-quoted, as the writer
   spells it (`headline: "Approved: continue to close-out."`), and a person's own words keep the
   quotes the answer file gives them: a plain value holding `: ` is a nested mapping to YAML.
5. The very next action is the **re-validation write**: `write-state --state=<state> --next` with
   `{}` as the patch file's body (engine § *The invocation contract*), described as
   re-validating the recorded answer. Not a no-op: the writer reads
   back the files `gate-answer` wrote, self-checks them and re-publishes it, recording what the
   answer implies — a person's answer its `by: operator` and label, the gate's values, the
   provenance keys and a direction's mark copied from the request's answer block, and under a
   classifying policy the triage and settlement items — and regenerating `gates/index.yml`. It also
   re-emits, quoted, a summary entry holding a plain value a YAML parser would misread, with a note.
   None of that is drift.
   Act on what follows the `next:` line as the engine skill says. After a continue the walk
   briefs the next step; after a stop it prints the stop line from disk; after a revise at
   `held-approval` it prints nothing more, because `gate-revise` comes first; a continue or a stop at
   `held-approval` prints nothing more, and the session carries on at the closing node's close-out step.
6. A refusal at step 5 is `RUN-FAILED: <code>`, reported verbatim, and the run stops there:
   the operator repairs the directory or starts a new task. **Never repair the state file to get
   past it** — editing further with the same tools compounds the drift.

**A call denied on this path.** A host may carry a hook that denies a session's writes to a run
waiting on a gate, because another session is driving that run, and on a first line from a person it
may deny `resume-check` there as well. Whether it does depends on the run, and a hook cannot read the
prompt, so a stamped line can be denied too. When a hook denies the first write while you record an
answer, or denies that `resume-check`, nothing was recorded. When it denies a later write, the record is
part-way through. Stop, tell the person which and what the denial says to do, and try no other way: a
denied `resume-check` is no reason to look for the answer with other tools. What the denial names wins over the fixed words in this section.

**A question set answered.** A `GATE-ANSWER` for a node that asked a question set is folded
the same way, with three differences, because the node asked from inside its work:

1. **Validate every question, not one option.** The answer file beside the request
   (`gates/<node>.answer.<operator>.yml`) carries `answer.answers`: each question's id mapped to
   an option id, a list of option ids for a multi-select question, or `{other: "<text>"}` where
   the question takes the operator's own words. The first question falls back to
   `answer.option`, which is what the `GATE-ANSWER` line carries. A question with no answer, an
   id the question does not offer, a list for a single choice, or own words where they are not
   taken → `GATE-INVALID: <reason>`, nothing written, still suspended. A line that differs from
   what is written is refused the same way.
   A request carrying `rework` takes `answer.rework: {note}` and leaves questions unanswered,
   `answer.option` then absent or `rework`. A request without it answered with `rework` →
   `GATE-INVALID: <reason>`, nothing written, still suspended.
2. **`gate-answer` records, in this order:** the answer block, whole **less `grants`**, in
   `gates/<node>.request.yml` in place of its `answer: null`; then the node's `status` back to **`running`** — never
   `completed`; then `gate_pending: null` last. Then the empty-patch re-validation, as in step 5, with `--next`. The node is `running` again, so nothing more is printed.
3. **Then record the answers through the writer**: send
   `{"node_summaries": {"<node>": {"answer": <the answer block, whole>}}}`, the block as the
   answer file holds it. The writer reads the questions from the node's request
   file and records one `by: operator` decision per question answered, plus one marked
   `rework: true` for a change, dropping a stray `grants` an older driver sent. Compose none
   of it. For a change the write prints its `asked:` lines and how to reply. Then continue the node
   from what it wrote to disk before it asked.

A refusal at step 3 is `state-question-answer-invalid` or `state-rework-not-offered` (`references/writing-state.md` § *When a write is refused*).

**A checkpoint answered with picks.** A `GATE-ANSWER` for a request that carries `choices` may
answer with `option: choices` and, beside it, `picks` (a choice's name to a way id, or
`{other: "<words>"}`) and `ask_first` (names to explain before they are answered); one of the two
is required, and a checkpoint with a real option named `choices` is answered by it when neither is
there. `gate-answer` folds it in this order:

1. **Check:** every name is one of the request's `choices`, every way one it has, `picks` or
   `ask_first` is not empty, no name is in both, and no `ask_first` stands beside another option.
   Else `GATE-INVALID: <reason>`, nothing written. Fold `picks` beside another option as that
   option alone, the block whole in both places, the line `status: completed` and step 4 skipped:
   the write records both. A revise's `gate-revise` comes after step 5's write.
2. The answer block in the request file, in place of its `answer: null`.
3. The same block, whole, as `node_summaries.<gate>.answer`, every text value quoted.
4. The gate's line under `workflow.nodes` in one edit: `status: pending`, `attempt` one higher,
   `asked_again` one higher (absent is 0). Skipped when the status is already `pending`, so a
   second pass counts nothing twice.
5. `gate_pending: null` last, then the empty re-validation write with `--next`.

That write turns the block into picks with the driver's name, time and provenance and removes it;
any later write does the same, so a session that ends in between loses nothing. It prints the
lines of *Terminal mode* after a pick, and for `ask_first` one `explain: <question>` line per name
and one explained `gate-request` call for them all (`explanations` in the patch file), in place of the
brief. Correct the documents only now. A choice in neither list
stays unanswered and is in the next request. A second identical line answers
`GATE-ALREADY-ANSWERED`; a re-drive reads `choices_owed`, corrects, then briefs the
gate. The revision number and the ceiling of ten revises read `attempt` less `asked_again`, which is
the writer's and a patch's is dropped. An older driver shows the options with nothing recommended,
and its plain continue leaves every unanswered choice open.

**`held-approval` answered.** A `GATE-ANSWER` at the closing checkpoint is folded as a gate's
answer, its status written `completed`. The suspend left the closing node `running`, so it is
not in the ready set: do not take the ready set first:
- after a continue — the empty-patch re-validation records the approvals — or a stop, carry on
  with the closing node at its close-out step (*Ending a dispatched run*);
- after a revise, run `gate-revise --node=held-approval` with the note, as *Revising at a gate*
  says; it resets the stretch, the closing node included, and then the ready set is taken.

**A first line from a person.** Someone opens a session in the run's checkout, or resumes one, and
says "carry on", or names the run with a command. No line is stamped, so the session reports where the
run stands and writes nothing, whatever the disk holds, and a call denied on the way stops as *A
call denied on this path* says. This holds for a run whose driver is `cockpit` or `dispatch`; any
other run resumes as `SKILL.md` § *Resume* says.

**On such a run, a session given a person's first line records nothing at all, not even an answer on
disk, and never takes an answer from the person in the session.** An answer is folded only on a stamped
line. Offer no way to answer here and write nothing into a request, an answer file or the state on what
the person says: a driver's audit stops a run on such a fold.

**Try `resume-check` first**, before reading anything else, from the project root with the script's
absolute path under the plugin root, as for every engine call:

- **Told the run:** `resume-check --state=<run directory>/orchestrator-state.yml`. A refusal is
  relayed as `SKILL.md` § *Resume* says.
- **Told none:** `resume-check` with no flags. It writes nothing and lists under `waiting` the runs
  under `.maister/tasks/*/*/`, `.maister/umbrella/runs/*/` and `.maister/umbrella/runs/*/runs/*/` with a `gate_pending` that is not null,
  leaving out a copy set aside beside a run; each carries its `task_path`, `state`, `driver_kind` and
  `gate`, and `unreadable` names any state it could not read. With none, say *No run here is waiting
  on an answer, and nothing was recorded. Say which run to carry on.*, naming any unreadable folder
  after it. With several, name their directories after *Several runs are waiting on an answer, and
  nothing was recorded. Say which one to carry on.* With one, that entry is the report.

The report's `gate` is there while the run waits: its `node`, `request` and `asked_at`, its verdict
`answer_state`, and `answer_files`, each with its `file`, `path` and `usable`, the `reason` when it is not
usable, and what it holds of `option` or `answers`, `picks`, `ask_first`, `answered_by` and `at`. It carries `part_recorded` only
when the run's record is part-way through: its marker is still set, yet the list says what is already
written, `answer-block` and `node-completed`. Go by it: never list
`gates/`, guess an answer file's name or judge a file again. A file is **usable** when it parses, its
`answer` block holds `answered_by`, `at` as a UTC stamp and an `option` or `answers`, and that `at` is
not earlier than the request's `asked_at`: answer files stay on disk, and after a revise asks a gate
again the earlier round's file answers a question no longer asked.

- **No `gate`:** say *This run is not waiting on an answer, and nothing was recorded. It is driven
  from where it was started: carry on there.* Re-driving a run is its driver's.
- **`gate` carries `part_recorded`,** whatever its `answer_state`: say *This run's record is part-way
  through, and nothing more was written here. Go back to where the question was asked: it carries the
  run on, or gives you the line to send here.* Never finish it or repair it.
- **`answer_state` is `one`:** say *An answer from <answered_by> is recorded, and nothing more was
  written here. Go back to where the question was asked: it carries the run on, or gives you the line
  to send here.*, with the name from the usable file.
- **`answer_state` is `none`:** say *This run is waiting on an answer, and nothing was recorded. Answer
  where the question was asked.*
- **`answer_state` is `unusable`:** say *This run is waiting on an answer, and nothing was recorded. An
  answer is on disk but cannot be used: <each file's name and reason>. Take it up where the question
  was asked.* A file without a valid `at` never gets one from a clock.
- **`answer_state` is `several`:** say *This run is waiting on an answer, and nothing was recorded. Several
  answers are on disk and nothing says which one stands. Take it up where the question was asked.*, then
  name the usable files and who answered each. None is chosen.

Use these words as they stand. They are all the session can truthfully say about what to do next:
add no other step, and no line of your own to send, except what a denial names.

## The request and the session that asked

**The `gate-request` verb** derives everything from `--state` — the run directory, the `gates/`
directory and the frozen graph the node id is checked against. A document sent in place of
`--node` is `{node, kind, question, context?, options[], the multi-choice flag, run_id?}` — the
flag read under the question tool's own spelling too, on the request and on each question, with a
`note:` line, and written under the request's — and the
verb supplies `version`, `asked_at` and `answer: null` itself and **refuses a caller that sends any of the three**. It also
sets each option's `effect` — `continue`, `revise` or `stop` — from the frozen definition, for a
gate, the closing checkpoint and a node's question set alike, so a reader of the request finds
what every option does without the definition: a document need not state it, and one that states
another is corrected. An option the definition does not give the gate is left as sent. `since` is the
request's own `asked_at`.

The marker may carry one more key, `asked_by_session`: the id of the
session that suspended on the gate, in that session's own word, taken by one order:
`MAISTER_SESSION_ID` when whoever launched the session set it, else the variable of the session's
own host — `CLAUDE_CODE_SESSION_ID` on Claude Code, `COPILOT_AGENT_SESSION_ID` on Copilot, `CODEX_SESSION_ID` on Codex, `ANTIGRAVITY_CONVERSATION_ID` on the Antigravity CLI, `OPENCODE_SESSION_ID` on opencode — and
never another host's. The session's host is the stamp of the plugin tree it runs (`claude`,
`copilot`, `codex`, `agy` or `opencode`): each host loads the tree built for it, so nothing declares a host at run
time. A `MAISTER_SESSION_ID` that cannot name a file is no id, and the host's variable is not
tried after it. A reader that names the asking session follows the same order.
The display files — the run pointer and, on Claude Code only, the session's markers — are not named by this order: they
are named by the host's own session id alone, whatever `MAISTER_SESSION_ID` holds. It is optional — written only on a `cockpit` or `dispatch` run whose session has an id by that order, and left out, never written null or empty, on any other host or with no id — and
it is cleared with the marker when the answer is folded. It never writes, and is never read as,
`orchestrator.driver.session`. Readers of the marker ignore keys they do not know.

## Choosing a stop option

A stop option ends the run, and ends it completely:

- `task.status` becomes `stopped`;
- **every unexecuted node is recorded `stopped`**, the final node included;
- no further node executes, and no completion or summary node gets a courtesy run.

A stopped run is a legitimate outcome, not a failure. Do not print `RUN-FAILED` for one, and
never re-ask a gate the operator has already answered — a gate a revise reset is the one gate
asked again, because the operator asked for exactly that, and a driven revise that came without
its note is asked again for it (*Revising at a gate*).

## The closing checkpoint held-approval

When no checkpoint follows a held choice, the run raises one of its own before it closes, under
the held rule (`references/in-node-questions.md` § *When the policy classes a question*). `held-approval` is a reserved id, never a node of the
frozen graph, so no definition and no `graph_hash` changes. In a run that records
`classes_questions`, the closing node runs `gate-brief --node=held-approval` before its closing
patch, and so before the close-out of a dispatched run (*Ending a dispatched run*):
- it prints one line, exit 0, saying nothing is held for approval — nothing waits: close the run as usual;
- otherwise it is asked like a gate, by the run's driver: in session with the picker, or suspended
  with `gate-request` — the writer accepts its `status` writes for exactly this. The brief
  composes its options: continue ("Approve and finish"), one `revise-<node>` per node holding a
  choice, and stop — and while a held question has no choice yet, no continue, the revise of its
  step recommended;
- its answer is one `{option}` item under `node_summaries.held-approval`. A continue records the
  approvals, then the closing patch follows; the writer refuses it
  `state-held-approval-not-askable` while the checkpoint is not askable, or under a driver unless
  this round's pending request answered continue. A revise goes through `gate-revise`
  (*Revising at a gate*); a stop ends the run — the closing patch records the closing node and
  `task.status` `stopped` — with the held choices unapproved.

It is askable once nothing is owed but the running closing node; earlier it is refused
`gate-brief-not-askable`, naming what is still owed. **One exception, the no-choice rule:** while
a held question has no choice yet, a reached checkpoint is asked only when one of its revises
re-runs a step holding one, recommending the revise that re-runs the most of them; another
reached checkpoint refuses `gate-brief-not-askable`, naming the one to ask. When no reached
checkpoint has such a revise — a sub-run ready to start after the step counts as one with none,
and the writer refuses to start it (`state-subrun-held-open`) — `held-approval` is asked at that
point instead, and its revise, with the choice in the note, re-runs the step and everything
after it.

## Ending a dispatched run

**A dispatched run's close-out publishes through the outbox close-out verb** — carrying the
grade and the summary the seed's close-out contract asks for — **and only after the closing patch
has recorded the run finished.** The order is fixed:

1. the closing patch: the closing node's outcome and `task.status`;
2. the commit, when the task or the seed asks for one, the run's folder in it when the project
   commits its task folders. One that fails leaves the state as it is, and the close-out's grade
   and summary say so;
3. the close-out, naming that commit where the contract asks for it;
4. `run-complete`.

A commit made for the close-out, or by a driver acting on it, so never carries an unfinished copy
of the run's state. **The commit never ends the turn**: the close-out and `run-complete` come in
the same turn as the commit, even when the commit's hooks or tests take a while. Wait for the
commit in that turn, never in the background. A state that reads finished therefore does not say
the close-out was sent: only the outbox does.

**The driver's rule on committing the run's files wins**: when its brief says not to commit the
state file, or the task folder, leave it out of every commit; whatever is committed must read
finished.

The outbox is the chain's only way to learn a dispatch is over, so `run-complete` refuses a run that never
published. If the outbox cannot be written, the outbox verb hands back a `DISPATCH-RESULT:` line
instead; that line is then the turn's last line and no `RUN-COMPLETE` is owed. A run that is
not dispatched has no outbox. Omitting `run-complete`'s `--outbox` and `--dispatch-id` is refused like an unpublished close-out.

**No close-out while a choice is held.** In a run that records `classes_questions`, the closing
node runs `gate-brief --node=held-approval` before its closing patch, and starts the order above
only after one of these:
- the brief's one line saying nothing is held for approval: publish as usual;
- a continue: the approvals are recorded, then publish as usual;
- a stop: the closing patch records the stop, then publish the close-out a stopped dispatch owes;
- the driver's request writer refusing the `held-approval` request: write the closing patch
  recording `task.status: completed`, never `failed`; then publish the close-out graded `failed`,
  its summary naming each held choice — node, question, choice — as awaiting approval, and run
  `run-complete`, which ends the run `RUN-FAILED: run-held-unapproved`. Only a completed run is
  judged for held choices; a failed one would end on a failed-node marker and hide them.

`run-complete` judges held choices before the close-out, so a close-out published too early
never ends such a run `RUN-COMPLETE`.

## Revising at a gate

A revise option sends the run back: the stretch from the option's `reruns` node to the gate runs
again with the operator's note, and the gate is asked again once it has. The grammar's § 6 has
the rule; here is what the engine does with the answer.
An answer a person wants back is no revise: `references/in-node-questions.md` § *A settled choice
asked again*.

**Terminal mode.** When the operator picks an option whose `note` is `true`, ask what should change
before writing anything, and ask it at once: the question is the very next call after the gate's
answer. Read none of the stretch's artifacts, compose no suggestions of your own and print
nothing in between.
<!-- rich-picker -->
The gate's `answer` line for that option names the call that prints the question: run it, alone,
and ask what it prints. With two suggestions or more it prints the question tool's arguments —
pass them whole and unchanged, as at the gate, no suggestion recommended or chosen in advance —
under one `note` line for the note each option sends: the note is the chosen options' notes, a line
each, then any text typed through Other, its lines kept. With fewer it prints the question as words,
under a line that says so: send them as your message, word for word, and end the turn — no
question tool call, which lists two options at the least, and no options of your own. The
reply is the note; a reply of "yes" sends the one suggestion the question names. The `send it:`
line above the question is the call below, spelled for this gate and option.
<!-- /rich-picker -->
<!-- copilot
`gate-brief --ask --note=<the revise option>` prints that question's call: pass the JSON it prints
as the arguments, whole and unchanged, as at the gate. Its one property, `note`, offers the suggestions,
any of them, none recommended; the note is the chosen values, a line each, then any text typed
through Other, its lines kept. With fewer than two suggestions the property is text, and the reply is the note —
a reply of "yes" sends the one suggestion the question names.
-->
<!-- codex
The gate's `answer` line for that option names the call that prints the question: run it, alone,
and ask what it prints. With two suggestions or more it prints a `request_user_input` call of one
question, `note`, a single choice of up to three suggestions, none recommended, under one `note`
line for the note each label sends: the note is the chosen suggestion's, or None of the above's
note, the person's own words. With fewer it prints the question as words, under a line that says
so: send them as your message, word for word, and end the turn — no question tool call — and the
reply is the note, taken on your word; a reply of "yes" sends the one suggestion the question
names. An empty result, or None of the above with no note, is no note: run the same call again,
then ask the note as typed text. The `send it:` line is the call below, spelled for this gate and
option.
-->
<!-- agy
The gate's `answer` line for that option names the call that prints the question: run it, alone,
and ask what it prints. With two suggestions or more it prints an `ask_question` call of one
multi-select question of the suggestions, none recommended, under one `note` line for the note
each label sends: the note is the chosen suggestions' notes, a line each, then any Write-in
text, its lines kept. With fewer it prints the question as words, under a line that says so: send them as your
message, word for word, and end the turn — no question tool call — and the reply is the note,
taken on your word; a reply of "yes" sends the one suggestion the question names. `User
Skipped`, or an empty result, is no note: run the same call again, then ask the note as typed
text. The `send it:` line is the call below, spelled for this gate and option.
-->
<!-- opencode
`gate-brief --ask --note=<the revise option>` prints that question's call: run it, alone, and
pass what it prints to the `question` tool whole and unchanged, as at the gate. With two
suggestions or more it is one question, `note`, its options the suggestions, none recommended,
any of them chosen: the note is the chosen suggestions' notes, a line each, then any answer
typed in their place, the person's own words, its lines kept. With fewer it prints the question as words, under
a line that says so: send them as your message, word for word, and end the turn — no question
tool call — and the reply is the note, taken on your word; a reply of "yes" sends the one
suggestion the question names. A dismissed question, an empty answer or one shown as Unanswered
is no note: run the same call again, then ask the note as typed text. The `send it:` line is the call below, spelled for
this gate and option.
-->
**A note is read line by line.** So is a change to a question set. Each line is one point, numbered in the order sent. Keep the person's lines as they typed them, one `\n`
between two in the JSON, never merged or reworded. The `reruns` step replies to each, and a later step again to one it finishes
(`references/node-summaries.md` § *Replies to a change*), and the next checkpoint and its request
carry them as `asked`: 20 lines at most, the rest counted in `asked_more`, and a line past 1000
characters cut, what is left out counted. `before`, the result the person last read, stands only on
a line whose reply changed since a follow-up showed it. A line approved while not done comes at one
later checkpoint as `asked_earlier`: `before` is what was approved, no `result` that no
step since reported at least as much. In both lists `also` is another reply on record, never the line's
result: a later step reported less, or, with `run_again`, a step gave it before it ran again and has said
nothing newer. A line whose `result` is `done` may carry it too, and stays done. The record holds it whole; `gate-revise` warns `revise-note-long`.

When nothing is chosen and nothing typed, there is no note: ask the gate again from its brief.
A send-back with no person's answer to it is refused with the writer's `state-answer-needs-person`
(`references/writing-state.md` § *When a write is refused*): stop and ask the gate with the question
tool.
Then write `{"note": "<the note>"}` to the patch file and run `gate-revise
--state=<state> --node=<gate> --option=<id> --patch-file=<the patch file>`. That one call is the
whole record — the answer, the note, the reset and the dashboard. Take the ready set from the
state again: the `reruns` node is the next to run, and its prompt carries the note through
`prior-context`.

**Driver-suspended mode.** The request's revise option carries `effect: revise`, `note: true` and
the `suggestions`, as `gate-brief --request` wrote them into the request. The answer's option id arrives on
`GATE-ANSWER` as any answer does; its note arrives on the answer file the driver writes beside the
request — `gates/<node>.answer.<operator>.yml`, under `answer.note`. Read it with the read-only
tools, fold the answer exactly as *Driver-suspended mode — resume* says, run the empty-patch
re-validation, then write `{"note", "answered_by", "at"}` — `at` the `GATE-ANSWER` stamp — to the
patch file and run `gate-revise`. **Keep that order**: the re-validation records the answer and any
`picks` sent beside the change, and a `gate-revise` before it is refused. It recognises the answer the fold recorded and completes it in
place. A note the fold kept on the decision is taken when the patch file carries none. Who answered,
when and by which route are the driver's answer's own, read from the request's answer block (or the
one answer file beside it) when the patch file leaves them out; a patch value that differs from the
answer is set aside with a `revise-answer-differs` warning, and the answer's is recorded. With no note on the answer file, the note is the first suggestion's, and the
decision carries `answered_by` from the line as usual.

**A driven revise with no note is asked again.** When the option offered no suggestion and the
answer file carries no note, or a blank one, there is nothing to send back with, and no note is
invented. The request was still answered, so fold it as one, minus the decision: record the
`answer:` block in the request file in place of its `answer: null` line, as *Driver-suspended mode — resume* step 4 says, then set the gate's `status: pending` and raise its `attempt`
by one — the same count a revise's reset raises — then write `gate_pending: null` last and run the
empty-patch re-validation. Write no `node_summaries` entry, no `completed` and no `gate-revise`:
nothing is recorded as a revise and nothing is reset. Then ask the same gate again by the driven
write order, with `gate-request --node=<gate> --reask=<the option id>`: a new request for the same node
in its next attempt — a gate asks once per attempt, which is why the attempt is raised.

**What a driver asks again, and with which flag.** A gate whose stretch a revise re-ran is asked
again with no flag; a node's question set a revise re-ran is asked again with `--patch-file`, holding only what the note reopened or added, as
in its first attempt — the verb refuses `--reask` beside it, and the fold keeps the earlier
attempt's answers as history (`references/in-node-questions.md` § *When a question suspends*).

**A revise is never recommended**, and a driver that defaults an answer never defaults to one.

**What the reset leaves.** Every node of the stretch is `pending` with its clocks and values gone
and its `attempt` one higher; a guarded node in it is judged again once the rerun node records
its values, and a gate in it is asked again. The summaries stay until the nodes re-complete and
rewrite them field by field, so the brief and the prior context still show what the previous
attempt found (`references/writing-state.md` § *Writing state*). The one exception is a node of
the stretch, not a gate, that is then recorded `skipped` with no summary: the writer drops its
earlier summary and lists it as `node_summaries.<id>`. A gate's own summary stays, for it holds
the revise decision. The gate's decisions keep every
revise, and a later answer at the gate is added after them, never over them. The request and each
explainer of the stretch are first copied under `gates/attempts/`, and the dashboard links the
copies beside the step; the closing checkpoint `held-approval`, which is no phase, has its copies
linked from its band, the one that waits at it or ends the run.

**A ceiling, not a budget.** A revise the user chooses is theirs to make as often as they want;
the engine holds only a safety ceiling of ten per gate, against a runaway loop. At the ceiling
the brief stops offering the option, leaving continue and stop; the verb refuses an eleventh.

**Resume.** A run caught between a driven fold and `gate-revise` — the gate `completed`, its last
decision a revise option without an `attempt` — is found by `resume-check`, whose `revision`
field says `applied: false`. Run `gate-revise` for it before anything else, with the note from the
answer file; do not walk the ready set first, or the run moves past the gate as if the answer
had been continue. A gate `completed` whose summary still holds an `answer` no decision records —
the answer file's block, kept as it was copied — is reported under `unfolded_answer`, and its `next`
leads with the flat write that records it; for a revise option `gate-revise` follows, with the note.

**For a held choice.** While choices are held for approval, a frozen gate offers, beside its own
options, one `revise-<node>` for each node holding a choice that sits behind it (in its needs
closure) and that none of its own revises already re-runs — its note required, never
recommended except under the no-choice rule (*The closing checkpoint held-approval*). Its
stretch, count and ceiling are the gate's own; it is not offered at the ceiling, when its id is one of the gate's
own options, or when its stretch holds a sub-run that has started. `gate-revise
--node=<gate> --option=revise-<node>` applies it like any revise. It approves nothing; the other
held choices stay held for the next continue.

**At `held-approval`.** The closing checkpoint has a revise rule of its own: `revise-<node>` names a
node that holds a choice, and its stretch is that node and every frozen node downstream of it,
the closing node included, all reset in one write; a run already recorded `completed` goes back to
`in_progress`, and the checkpoint back to `pending`. In a dispatched run a revise publishes nothing:
the stretch, the closing node included, runs again. Its revision count is the revises already
recorded on `node_summaries.held-approval`, plus one, against the same safety ceiling of ten. The note
reaches the re-run node through `prior-context`, as any revise's does. The refusals below hold
for it too: an option naming no node that holds a choice, the checkpoint not current — another
node still owed, or a driver's answer awaited on another gate — the safety ceiling reached, a stretch
holding a sub-run, a missing note.

| Refusal | Response |
|---|---|
| `revise-not-a-gate` | `--node` names no node of the run, or a node that is not a gate. Nothing was written. Correct `--node` to the gate the operator answered and run the verb again; no state write fixes this. |
| `revise-option-unknown` | `--option` is not one of the gate's revise options — its own, and a `revise-<node>` for a step holding a choice while it offers one (*For a held choice*); the message lists them. Nothing was written. Correct the id — the option's id, never its label. A continue or a stop is recorded as an ordinary answer (*Terminal mode*), not through this verb. |
| `revise-note-missing` | The patch file carries no note, an empty one, or an `at` that is not a UTC timestamp. Nothing was written and the patch file is kept. Put the note the operator gave — the chosen suggestions and anything typed — into it, send the answer's own stamp or no `at` at all, and run the verb again. |
| `revise-gate-not-current` | The gate is not the question the run is asking: something it waits on has not ended, it is already answered, a revise already reset it, or a driver's answer is still awaited. Nothing was written. When the message says the answer is in the state file but not recorded yet, run the `write-state --next` with `{}` it names, then this call again. Otherwise do not repeat the call; take the ready set from the state and ask the gate the run is actually at. A second call after a revise that landed is refused this way, which is what makes it safe. |
| `revise-budget-exhausted` | The gate has reached its safety ceiling of ten revisions: no revises are left at this checkpoint. Nothing was written. Ask it again with its continue and stop options only; the brief no longer offers the revise, and the user decides between going on and stopping. |
| `revise-stretch-has-subrun` | The stretch holds a `workflow:` node that has started, whose child run would be adopted rather than run again; one still `pending` or `skipped` has no child and is reset with the rest. Nothing was written. At a frozen gate, validation refuses such a definition, so a run reaching this was frozen from one edited by hand: ask the gate again with continue and stop, and report the message. At `held-approval`, the held choice came before a sub-run that has run: approve it or stop. |
| any `state-*` code | The reset reached the writer and was refused; the writer's table (`references/writing-state.md` § *When a write is refused*) says what each means. Nothing was written. |

`stopped` is not only a status for unexecuted nodes: a `workflow:` node whose child run stopped
ran, waited and adopted that outcome, so it is recorded `stopped` **with** a summary, mirrored to
`skipped` per `references/writing-state.md` § *Recording an outcome — the detail*. The unexecuted nodes carry none, which tells the two apart.
