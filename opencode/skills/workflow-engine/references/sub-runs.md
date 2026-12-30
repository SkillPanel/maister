# Sub-runs — a `workflow:` node executed as a child run

A node whose `uses` names the `workflow:` scheme and carries no `dir:` starts a **child run**: a
sibling task directory with its own frozen graph, its own state file and its own driver, linked
back to the node that started it. The parent node waits, adopts the child's terminal status, and
exposes the keys the child's definition declares. A `workflow:` node that *does* carry `dir:`
keeps its dispatch meaning and is not a sub-run at all — one scheme, two mechanisms, told apart by
one key, which is why the first refusal below exists rather than a silent choice between them.

The engine's `SKILL.md` carries the summary; the hand-off verb, the walks, the matrix and the refusal table are here.

---

## Before any write — the checks that refuse

Performed in this order, each failing the **parent node** (and the run, unless a downstream node
catches it with `on:`) before anything is created:

1. the node carries `dir:` → `subrun-on-dir-node`;
2. the parent run's state carries `orchestrator.parent` → `subrun-recursion`. One level of nesting
   is what the design needs, and refusing on the link makes a cycle impossible without cycle
   detection;
3. the target resolves in none of the four homes → `subrun-target-unresolved`;
4. the interpolated `with:`, with the options a stage recorded for the node laid over it, misses an
   input the child declares required, or names one it does not declare → `subrun-input-missing` /
   `subrun-input-unknown`;
5. a key the node declares under `outputs:` has no entry of that name in the child definition's
   workflow-level `outputs:` → `subrun-output-unmatched`.

**All five are run by the `subrun-handoff` verb (*The hand-off verb*, below); the first three
through `subrun-path` (both verbs' rows and refusals: `references/verbs.md` § *The verbs a sub-run calls* and § *Refusals*).**
`subrun-path --state=<parent state> --node=<node>` — what gives the child its directory (*The child
directory name*) — refuses with the code of the first of checks 1–3 that fails, exit `1`. Checks 4
and 5 need the interpolated `with:` and the child's declared interface, which the hand-off verb
reads after W1. Every code has one spelling, an exported constant in the graph module, so this
file and the code that raises them cannot drift into two names for one refusal. Checks 4 and 5 also
run at validate time, as warnings, whenever the child definition resolves: the warnings are what an
author sees first, the refusals are what fail a run.

**A stage's options.** A run's stage map may carry `with:` for a stage whose nodes hold one
`workflow:` node (`references/grammar.md` § 3.4). The freeze records them on the stage, beside the
node they go to, and refuses there a key the node's own `with:` binds or, when the child definition
can be read at the freeze, a key the child does not declare. The hand-off lays them over the
node's interpolated `with:`, and check 4 then holds them to the child as it reads at the start.

---

## The hand-off verb

**A driver starts and adopts a child with one call, never by composing the writes below.**
`subrun-handoff --state=<parent state> --node=<the workflow: node> [--at=<the wake-up line's at=>]`
takes every step of a hand-off, in order, each the one write the walk gives it through the state
writer, so the state on disk is the state the separate writes leave:

1. read the child at the node's recorded `task_path` — gone, `subrun-state-missing`; its parent link
   naming another run or node, `subrun-child-foreign`;
2. let the child's `task.status` decide — not ended, or a cockpit child pending on a gate with no
   session yet (A10): nothing is written;
3. re-resolve the definition the child's own state names and compare hashes — `subrun-graph-drifted`;
4. W4, the adoption, by the ending table below;
5. record `skipped` each node due next that a false guard, or the `on: failure` rule, takes off the
   path — a gate the child's answer skipped carries its `answered_in`;
6. when the node due next is a `workflow:` node: W1, checks 1–5, the child's directory, W2 (skipped
   for `existing: adopt`) and W3.

**It continues from disk, whatever the node's status.** A `waiting` node is adopted; one already
adopted goes on at step 5; a `running` one (W1 landed, no link yet) at step 6 after W1; a `pending`
one the walk is due at starts at W1 — the first child as much as the next. So a re-run after a
crash anywhere is never an error: it finishes what the last call left. `--at` is the wake-up
line's stamp; no write of a hand-off records a decision time, so it is recorded nowhere.

**It ends on one line, after a blank line, below the paths each write changed**, and where the
session runs a step next, the walk `write-state --next` prints after a write follows it
(`references/verbs.md` § *The verbs every run calls*, its `write-state` row): a blank line, a `skipped:` line for each step it
recorded skipped, and one `next:` line — `next: <id> (<title>) — its brief follows` with the
brief after a blank line, the closing patch's line, or, with a `warning:` line on stderr, the plain
`run node-brief for it` line when the walk could not go on:

| Line | Then |
|---|---|
| `waiting: <node> run=<child-run-id> — the sub-run has not ended; nothing was written` | under a cockpit or dispatch driver, type the waiting marker from it and end the turn (A2) |
| `started: <node> run=<child-run-id> — the sub-run is frozen and linked` | walk one: the child runs in session, and the walk of the child follows, its first step's brief included; walk two: nothing follows — type the waiting marker from it and end the turn |
| `stopped: <node> run=<child-run-id> — the sub-run stopped and the stop patch is written: run run-complete` | run `run-complete`; no `RUN-FAILED` (A7) |
| the writer's own `next:` line, as the walk prints it | act on the brief that follows it, or close the run — a failed child with no `on:` node to take it is the closing patch, then `run-complete`, which prints the pinned reason |

A refusal is exit `1` and `{ok: false, code, message}` on stdout; the message names the writes
of this call that landed before it, and nothing after them was written. A refusal of checks 1–5
comes after W1, as it always has: the driver fails the node on it. The writer's own refusals —
`state-subrun-held-open` before W1 among them — come back with their own codes.

**The verb never prints `WAITING-SUBRUN`, nor any `RUN-` marker.** Who writes W1–W4 changed; who
asserts the marker did not (*Walk two*). The writer still takes the separate writes, so a run left
mid-hand-off by an earlier version continues; nothing else should send them.

---

## Walk one — a terminal driver, one turn, no marker

Every write below is the hand-off verb's (*The hand-off verb*); the table is what each one carries
and what a crash between two of them leaves on disk.

| Moment | The write | What it carries |
|---|---|---|
| **W1 — the node starts** | `write-state` against the **parent** state | `nodes.<node>`: `kind: workflow`, `status: running`. The writer stamps `started`. It refuses `state-subrun-held-open` while a step the node follows holds a question with no choice yet: settle it first (`references/gates.md` § *The closing checkpoint held-approval*), since no revise can re-run that step once the child has run |
| — | *no write* | the verb runs `subrun-path` for the node (checks 1–3 and the child's directory), interpolates `with:`, runs checks 4 and 5, creates the directory unless it reports `existing: adopt`, and validates and resolves the child definition, relaying its validation warnings unless it is a built-in with no overlay, whose warnings `--check` reports to an author instead |
| **W2 — the child freezes** | one `write-state` against the **child** state (engine Step 4) | `task` (title and description; the writer records status `in_progress`, and `task.key` when the child marks a tracker key input); `workflow` (`source`, `overlays`, `profile`, `graph_hash` exactly as `resolve` printed it, `grammar_version`, `name`) **together with** its `nodes`; `orchestrator.options.inputs` (the interpolated `with:`, plus `embedded: true` when the child declares that input); `orchestrator.driver` (`{kind: terminal}`); `orchestrator.parent` (`{run, node}`, exactly as `subrun-path` printed it as `parent`: `run` is the parent's directory relative to the project root, never its bare run id, and a freeze sending anything outside `.maister/` is refused `state-patch-invalid`); `orchestrator.completed_phases` and `orchestrator.failed_phases`, both `[]`, which the writer seeds at the top of the block when the patch omits them; and `orchestrator.created`, which the writer stamps from its own clock when the patch omits it, as it does at any run's freeze — a driver drives no run without one. `updated` is the writer's own: it stamps it *after* applying the patch, by the same append rule that lands a key the region does not already carry at the end of it, so the block ends with `updated` below `parent`. A child's freeze is necessarily that run's first write: a state file carrying no `workflow:` block is refused `state-incomplete`, so there is no initialise-first, freeze-second two-step to spread it over. Its output opens with a line saying not to relay the banner: the parent never relays it, and its walk goes on. |
| **W3 — the parent records the link** | `write-state` against the **parent** state | `nodes.<node>`: `status: waiting`, `values: {task_path, run_id}`, both exactly as `subrun-path` printed them. A link written by hand beside `running`, or alone onto a `running` node, is recorded `waiting` all the same, with a `note:` line. From here on every write to the child is held to that `task_path`: a child state in any other directory is refused `state-subrun-path-mismatch`. A freeze sent before W3 is held to the task-directory shape instead — `.maister/tasks/<type>/<name>` under the project root — so a child frozen beside another kind of run, or inside its parent's directory, is refused the same way |
| — | *the child runs, in session* | the ordinary engine loop against the child's state. Child gates are asked with the host's question tool and answered in the same turn; the child's own close-out runs `run-complete` with no wrap-up, since the parent's own ending carries it |
| — | *no write: the re-resolve* | the verb reads the child's state, re-resolves the definition **it** names, compares hashes, reads its declared `outputs:` and the producing nodes' declared paths |
| **W4 — the parent adopts the outcome** | `write-state` against the **parent** state | `nodes.<node>`: the mapped status, `values` re-sent whole as `{task_path, run_id, …copied values}`; `node_summaries.<node>`, onto which the writer appends every artifact the node declares that the child wrote, spelled relative to the parent's run directory, and whose `absent` names each declared artifact the child never wrote because a guard skipped the child node that writes it |
| — | continue | the verb records the skips due next, then starts the next child or prints the `next:` line; `${<node>.artifacts.<key>}` and `${<node>.values.<key>}` resolve |

**`WAITING-SUBRUN` is never printed under a terminal driver.** That is a rule, not an implication.
The turn does not end at W3, so a marker printed there would be a line nobody will ever answer and
a run an operator would believe was suspended.

---

## Walk two — a cockpit or dispatch driver, freeze, print, end the turn

W1, W2 and W3 are identical but for one field: W2's `orchestrator.driver` is
`{kind: cockpit, cwd: <project root>}` (a legacy `{kind: dispatch, cwd: …}` parent's child may
record its parent's kind) and carries **no `dispatch_id`**, which belongs to the dispatched run
alone, and **no
`session`**. The daemon assigns a session when it adopts the run; the engine never writes one.
Nor does W2 send `features`: the writer copies the parent's driver features into the child at the
freeze, as it copies the autonomy ceiling, so a child of a cockpit that shows question sets asks
its in-node questions too, and never gains a feature its parent lacks — nor `question-sets` from
a parent that does not carry them, such as the legacy `kind: dispatch`, whatever it lists
(`references/in-node-questions.md` § *In-node questions*, the driver table). A dispatched cockpit parent that lists it passes it on.

Then, and only then:

4. `WAITING-SUBRUN: <node> run=<child-run-id>` is printed as the **last** line of the turn,
   whole: node id first, `run=` second, nothing before or after it, and the marker carries no
   `at=`;
5. the turn ends. Nothing polls, nothing waits, no session is left idle.

**`WAITING-SUBRUN` is typed by the driver, and no verb emits it.** The engine's other two closing
markers come out of the `run-complete` verb — that is why the rule elsewhere is to echo the verb's
line and never to type a marker it did not give you — but nothing the engine ships prints the
string `WAITING-SUBRUN`: not a verb, not a module, not a constant. A driver that goes looking for
a tool to produce it will not find one, and a search of the scripts for it will not find it
either. The line above is composed by the driver from the hand-off verb's `started:` or `waiting:` line —
the node id and the child's run id, which W3 recorded as `values.run_id`. Hence the grammar is
pinned in prose rather than deferred to a tool's output, and hence the ordering rule that W2 and
W3 both land before step 4: the verb returns only after W3.

The distinction matters to whoever is about to trust one of these lines. A verb marker is printed
by the engine's own tooling at the point a run closes, after the closing write has landed and
whatever the verb does check has passed — a dispatched run's published close-out among them.
`WAITING-SUBRUN` asserts only that the driver *believes* it froze a child
and recorded the link — nothing re-read the disk to confirm it. So a reader takes it as a signal to
go look at the child run, never as evidence of its state, and the parent's own wake-up path takes
the same view: **the disk wins, always** (see the ending table and the `SUB-RUN-DONE` rule). Treat
the marker as the engine's testimony and a re-drive becomes a way to be told a comfortable lie;
treat it as a pointer and a lost, duplicated or stale line costs nothing but a re-drive.

**The parent does not drive a cockpit child and spawns nothing.** What it starts is a directory
and a frozen state file; the daemon discovers the child in its ordinary task-directory sweep — the
reason a child is a sibling directory and not a subdirectory of the parent — and spawns its
driver. Say what the parent does not do, or a reader assumes it owes the child a process it cannot
create.

**A sub-run serialises the parent's ready set.** Ready nodes execute one at a time in frozen-graph
order and the turn ends at the marker, so a second ready node — one in an unrelated parallel
branch included — does not execute while the child runs; each re-drive re-prints and ends until
the child is terminal. Under a terminal driver the same serialisation holds invisibly. An author
who wants work to proceed beside a sub-run needs two runs, not two branches.

---

## Ending, and the re-resolve that precedes W4

| Child `task.status` | Parent node | Parent run |
|---|---|---|
| `completed` | `completed` | continues its walk; declared outputs are exposed |
| `failed` | `failed` | ends `RUN-FAILED: sub-run <child-run-id> failed`, unless a downstream node declares `on: failure` or `on: always` |
| `stopped` | `stopped` | **stops outright**: one patch carries `task.status: stopped` and every unexecuted node `stopped`, then `run-complete` closes the run. No `RUN-FAILED` — a stop is a legitimate outcome |
| anything else (absent, `in_progress`) | unchanged, stays `waiting` | the waiting path runs again |

**What a child hands over.** A point an earlier step of the parent left for this step is listed in the child's briefs as `left for this run:`; when the child completes, what it last said of the point is added to the parent step's `risks` under the parent's name, with what an open one holds up, and one it never spoke to stays open there (`point-unsaid`). When a parent adopts a `completed` child, the hand-off adds the child's unanswered and left-open product choices to the parent step's `risks`, with their names and ways kept and `left_open` kept. A left-open one is not asked again; one the child could not ask is asked at the parent's next checkpoint. A child that failed or stopped hands over none.

**An answer given in the child can settle the parent's choice.** The brief of a child's step that can
ask lists each product choice still open in the parent, `open in the parent run:`, with its id. A
question that asks one takes that id and those words, unchanged, and offers those ways. When the parent
adopts the `completed` child, the state writer records the person's answer on the parent's step, with
`answered_in` naming the child's run and the step or checkpoint that took it. A choice is settled only
when a person answered the same words with the same options and that was their last word on it, whatever
id the question had. The whole answer must be one of the parent's ways, and where the child marked the
question itself, its ways and what each brings must be the parent's too. Send no such record yourself: a
patch's is dropped with a note. A choice the parent holds an answer for is left alone, and one the
person went past is settled. An answer that fails the test, own words and "I don't know yet" included,
settles nothing: the choice stays as it was and is asked again, the step's `unmatched_answers` counts
it, and the write prints one note with what the person said. Tell them so when the parent asks it again.

**The stopped row's W4 write carries a summary, and that summary says `skipped`.** A stopped
node used to be an unexecuted one, which writes no summary, so the mirror had no entry to make.
A sub-run parent falsifies that: this node ran, waited and adopted a stop, so its adopting write
carries a node summary like any other. The summary vocabulary has five members and none of them
is `stopped`, so the status is mirrored to `skipped` — the member that says *did not produce its
outcome, and not because anything broke*. `failed` would read as the `RUN-FAILED` the engine
deliberately does not print for a stop. The unexecuted nodes the same patch records `stopped`
still carry no summary; nothing about them changes.

**The failed row's reason is pinned, not free text: `RUN-FAILED: sub-run <child-run-id> failed`,
with the child run id spelled exactly as the parent node recorded it in `values.run_id`.** The
marker's grammar is `RUN-FAILED: <reason>`, so leaving the reason to the driver would put a
different sentence in every implementation's closing line for the one ending an operator most
often has to explain. The run-level `subrun-*` codes are not available here: each of those names a
refusal the parent itself raised before or instead of running a child, and this ending is the
opposite — nothing refused, the child ran and reported `failed`. Pinning the spelling is what lets
a reader, or a sweep over closed runs, tell the parent's own failure from an adopted one, and go
straight to the child that carries the reason.

**The parent must re-resolve the child definition before it copies anything, because the frozen
state holds no declaration.** A node entry carries a fixed key set and the workflow block six
scalars beside its nodes; neither holds `uses`, neither holds `outputs`, so the mapping from an
exposed key to a producing node and its declared path exists in exactly one place — the child's
definition file. Between the child's terminal status and W4 the hand-off verb reads the child's
state; re-resolves the definition **the child's own state names** — its `workflow.source`,
`workflow.overlays` and `workflow.profile`, never a path composed by the parent, because a caller
that could name the definition could name a different one; compares the freshly resolved
`graph_hash` with the recorded one and refuses `subrun-graph-drifted` on any disagreement; then
resolves each declared entry to its producing node and takes the path and the recorded value there.

This is the dispatch runtime's rule, not a new one: it re-resolves at every dispatch for the same
reason and refuses `dispatch-graph-drifted` on a mismatch. Two runtimes that read a definition
after a freeze must both prove it has not moved underneath them. Neither refusal is lifted by
re-freezing, because no verb re-freezes a run. The ways on are to put the definition back, or
to start a new run (`writing-state.md` § *When a write is refused*, *A changed definition never re-freezes an open run*).

**A parent gate the child's answer skipped names that answer.** When a parent gate's guard reads
a value the node adopted at W4, and the child exposes that value from one of its gates' `sets`,
the parent's gate is skipped on the child's answer: the question was settled in the child. The
writer records where, as the gate's `answered_in` (`references/writing-state.md` § *Recording an
outcome — the detail*), on the write that records the gate `skipped`. The driver sends nothing
for it.

---

## The child directory name

**Take it from `subrun-path`, never work it out.** The verb prints the child's `task_path`,
relative to the project root, and its `run_id`: the pair the parent already recorded for the node,
or, when it has recorded none, the pair the rule below gives, with `existing` saying what the
directory holds now. It reads and writes nothing — recording the pair stays with W3, because the
child freezes first and the adoption after a crash depends on that order. The rule is written down
here as the verb's specification, for a reader checking it, not for a driver to apply:

```
.maister/tasks/<child-type>/<parent-date>-<parent-slug>-<node>/
```

`<child-type>` is the child workflow's own task type: its name, for every workflow but migration,
whose type is `migrations`. `<parent-date>` is the parent directory's
`YYYY-MM-DD` prefix, or the current UTC date when it has none. `<parent-slug>` is the parent
basename with that prefix and its hyphen removed — the whole basename when there is no prefix.
`<node>` is the parent node id.

Normalisation applies **to the slug only**, in this order: lower-case; every character outside
`[a-z0-9-]` replaced with a hyphen; runs of hyphens collapsed to one; leading and trailing hyphens
trimmed. A slug that normalises to the empty string is omitted with its hyphen. If the assembled
name exceeds 100 characters the **slug** is truncated — never the date, never the node id — at the
last hyphen boundary that fits, and hard-cut when there is none.

**The node id is appended as the graph spells it and is never normalised.** A node id may end in a
hyphen, so a child directory may too. Rewriting it would break the one property the name exists
for: determinism. Both the directory-name pattern and the flow charset admit the trailing hyphen.

Three properties, each naming a failure. **Deterministic** — every input is the parent directory's
name and the node id, so a parent re-driven after a crash between W2 and W3 computes the same name
and adopts the existing child instead of starting a second one. **Unique** — the name carries the
parent's own, so two parents running the same child on one day do not collide. **Ordinary** — it
keeps the dated task-directory shape, so the existing walks find it and it lists and resumes like
any other run. Nothing about a child is special.

Adoption is by directory, not by scan, and `subrun-path` reports which row applies:

| The derived directory | `subrun-path` | The engine |
|---|---|---|
| does not exist | `existing: absent` | creates it and freezes the child into it (W2) |
| exists, holds a state file whose `orchestrator.parent` names this run and this node | `existing: adopt` | **adopts** it: W2 is skipped and W3 records the existing child |
| exists, holds no state file — a crash between the creation and the freeze | `existing: empty` | freezes into it. An empty directory carries no run and nothing is overwritten |
| exists, holds a state file whose parent link names another run or another node | refuses `subrun-child-foreign`, exit `1` | `RUN-FAILED: subrun-child-foreign` — it refuses rather than overwriting a stranger's run |

---

## The worked state pair

The parent node entry, in the writer's canonical one-line style, at four spaces, in the frozen key
order, every value through the flow emitter — a timestamp quoted because it carries a colon, a
task path not because it is inside the bare charset. While waiting:

```
    probe: {kind: workflow, status: waiting, started: "2026-09-21T14:03:11Z", needs: [intake-gate], values: {task_path: .maister/tasks/probe/2026-09-21-alpha-42-intake-probe, run_id: 2026-09-21-alpha-42-intake-probe}}
```

and after the child completed, with one declared value copied beside the two reserved names:

```
    probe: {kind: workflow, status: completed, started: "2026-09-21T14:03:11Z", completed: "2026-09-21T15:22:48Z", needs: [intake-gate], values: {task_path: .maister/tasks/probe/2026-09-21-alpha-42-intake-probe, run_id: 2026-09-21-alpha-42-intake-probe, conclusions: adapter-scope-bounded}}
```

`values.task_path` is repository-root-relative — the address shape the layout rule requires and
the one a cockpit can open — and `values.run_id` is its basename, carried explicitly because the
marker and the wake-up line are both checked against it. **The values map is replaced whole on
patch**, so W4 re-sends both beside the copied values; dropping them there is not a partial
update, it is the parent link deleted.

The child's `orchestrator:` block, written by the freeze in canonical two-space form. `parent`
lands after the patch's other keys, and the writer's own `updated` after it, because the writer
appends a key the region does not already carry at the end of that region — the position is
emitted, not chosen:

```
orchestrator:
  completed_phases: []
  failed_phases: []
  options: {inputs: {question: "How should the adapter be scoped?", ticket: ALPHA-42, embedded: true}}
  driver: {kind: cockpit, cwd: /Users/alex/code/acme-workspace, features: [question-sets]}
  gate_pending: null
  created: "2026-09-21T14:03:11Z"
  task_path: .maister/tasks/probe/2026-09-21-alpha-42-intake-probe
  parent: {run: .maister/tasks/development/2026-09-21-alpha-42-intake, node: probe}
  updated: "2026-09-21T14:03:11Z"
```

`parent.run` is the parent's repository-root-relative task directory rather than its id, so a
child that must find its parent has the address in hand rather than a name to sweep for; the id
the wake-up line carries is that path's basename. `parent.node` is the parent node id. The key is
written once, at the freeze, and never edited, so it is replaced whole rather than merged.

**The parent reads this key with an ordinary read-only tool**, and that needs saying: the state
writer is the only thing that *writes* state, but the adoption check and the W4 read are reads —
the no-editor-tool rule is about writes and is untouched.

The writer holds the key to a shape — a plain object, exactly `run` and `node`, both strings,
`node` matching the node-id spelling, `run` flow-safe and relative under the task root — and
refuses anything else under the **existing** patch-invalid code. The refusal vocabulary is closed
and does not grow because a key gained a shape check.

---

## Refusals, in one place

Two line-level tokens, printed in the manner of `GATE-INVALID` and `GATE-ALREADY-ANSWERED`, and
ten run-level codes carried by `RUN-FAILED: <code>` in the manner of `closeout-unpublished`.
Neither family joins the writer's twenty-seven refusal codes: nothing here is a write refusal.

| Name | Family | Raised when |
|---|---|---|
| `SUB-RUN-INVALID: <reason>` | line-level, printed | the wake-up line is malformed or does not match the state |
| `SUB-RUN-ALREADY-DONE` | line-level, printed | the named node is no longer `waiting` |
| `subrun-on-dir-node` | run-level | a sub-run was asked for on a node carrying `dir:` — use dispatch |
| `subrun-recursion` | run-level | the run already carries `orchestrator.parent`; a child starts no grandchild |
| `subrun-target-unresolved` | run-level | the named workflow resolves in none of the four homes |
| `subrun-input-missing` | run-level | the interpolated `with:` misses an input the child declares required |
| `subrun-input-unknown` | run-level | the interpolated `with:` names an input the child does not declare |
| `subrun-output-unmatched` | run-level | the node declares an output the child definition does not expose, or declares a path the child's producing node does not |
| `subrun-output-reserved` | validate-time error | a `workflow:` node declares an output named `task_path` or `run_id` |
| `subrun-graph-drifted` | run-level | the child definition was edited while the child ran: the freshly resolved hash disagrees with the one it froze. Put the child's definition back and resume the parent, or start again |
| `subrun-child-foreign` | run-level | the derived child directory holds a run whose parent link names another run or another node |
| `subrun-state-missing` | run-level | the child directory or state file is absent at the recorded `task_path` |

Every run-level code and the reserved-name one are exported from the graph module under one name,
so this table and any code that raises them share one vocabulary rather than two that drift. The
reserved-name code is raised at validate time; the three pre-start refusals and
`subrun-child-foreign` by `subrun-path`; every run-level code by the hand-off verb, and carried by
the driver into `RUN-FAILED: <code>`. Validate-time warnings keep the shape the existing
unresolved-reference warning has: `unresolved-subrun-input:<node>:<name>` and
`unresolved-subrun-output:<node>:<name>`.

`subrun-state-missing` is never a licence to re-create the child: the directory was either never
written or deliberately deleted, and re-starting would duplicate a run that may still be
executing.

**It writes nothing either, and the silence is a decision.** The alternative was to record the
node `failed` and let the run end there, which reads as tidier and is worse: it is the parent
inventing an outcome for a child it cannot find, and it is irreversible — an operator who restores
a directory that was moved, or a mount that came back late, then has a run permanently recorded as
failed over a lookup that would now succeed. Writing nothing leaves the node `waiting` with the
`task_path` and `run_id` that name what is missing, so the refusal is repeatable, the diagnosis is
still on disk, and the run recovers by re-drive the moment the cause is fixed. The cost is that
the parent is stuck until somebody acts — which is the right cost for a missing run, and the same
shape as A2's "no write" row, where repetition without a write is likewise the correct behaviour.

### The SUB-RUN-INVALID reason vocabulary

The token is contractual and so is one property of the reason: **it names the field at fault, in
that field's own spelling — `run=`, `node=`, `child=`, `status=` or `at=`, trailing `=` included.**
The rest of the sentence is prose for an operator and is not fixed. Without that property two
conforming engines could both print `SUB-RUN-INVALID: malformed line` and neither would be wrong,
which turns the whole line into a `false` an operator has to debug by hand against a grammar with
five fields. With it, the line says which field to look at, whoever emitted it.

Five worked examples, one per way a line can be wrong — illustrative wording, contractual field
naming:

```
SUB-RUN-INVALID: the field child= is missing
SUB-RUN-INVALID: the field node= appears more than once
SUB-RUN-INVALID: the field why= is not one of run= node= child= status= at=
SUB-RUN-INVALID: the field at= must be last; status= follows it
SUB-RUN-INVALID: the field status= carries "done", not one of completed failed stopped
```

The third names the offending field even though the grammar has no such field — an unknown key is
still a field at fault, and quoting it back is what tells an operator they typed `why=` for
`status=`. A mismatch against the state names the field whose value disagreed (`run=`, `node=` or
`child=`) by the same rule.

**Only the token and the field name are fixed, never the sentence** — the freedom the rule
leaves open on purpose.

---

## The two cross-checks, and the node they skip

Both warn at validate time — and only when the child definition resolves — and both refuse
unconditionally at run time. Every input the child declares `required: true` must be present in
the node's `with:`, and every key in `with:` must be an input the child declares. Every key the
node declares under `outputs.artifacts` or `outputs.values` must be exposed under the same name by
the child's workflow-level `outputs:`, and for an artifact the path the node declared must be the
one the child's producing node declares. Binding is by name; there is no renaming grammar.

**A node carrying `dir:` is skipped by both.** Such a node is a dispatch, and the workflow it
names resolves in the *member* repository rather than this one — so holding it against a local
file of the same name would warn about a disagreement that does not exist, on every node of every
workspace chain. **The reserved-name check still applies to it**, because that one is a rule about
what a `workflow:` node may declare, whatever ends up running it. Nor is its outcome a child's
status: it is mapped from the dispatch's close-out grade (`references/in-node-questions.md`
§ *A dispatch closed out partial*).

---

## The interruption matrix

| # | Interruption | Required behaviour |
|---|---|---|
| A1 | crash after W2, before W3 | the re-driven parent runs the hand-off verb again; its `subrun-path` step prints the same directory with `existing: adopt` — the child's `orchestrator.parent` names this run and this node — so it **adopts** the child and writes W3. Exactly one child exists |
| A2 | a re-drive arrives while the child still runs | no write — the hand-off verb prints `waiting:`, nothing changed, so the last projection is still current. `WAITING-SUBRUN` is re-printed unchanged and the turn ends. Repeatable without limit and without a second child |
| A3 | a duplicate wake-up after the node already completed | `SUB-RUN-ALREADY-DONE` is printed, nothing is written — the node keeps its recorded status and values, and the last projection is still current |
| A4 | the child directory is missing at the recorded `task_path` | the hand-off verb refuses `subrun-state-missing`: `RUN-FAILED: subrun-state-missing`, and **no write**: the node stays `waiting` with its recorded values and the last projection is still current, so every later re-drive reaches the same refusal until an operator restores the directory or edits the run. The child is never re-created and the run never silently re-started |
| A5 | the parent run is stopped while a child is waiting | the child keeps running and finishes as an ordinary run; its parent link dangles, which is tolerated. Nothing tells the child, and nothing should |
| A6 | the child fails | the parent node is `failed`; the run ends `RUN-FAILED` unless a downstream node declares `on: failure` or `on: always` |
| A7 | the child is stopped | the parent node is `stopped`, `task.status` becomes `stopped`, every unexecuted node is recorded `stopped` in one patch, and **no `RUN-FAILED` is printed**. The parent node's own summary is written and mirrors `stopped` to `skipped`; the unexecuted nodes carry none |
| A8 | a child gate is raised while a parent write is outstanding | cannot happen: W3 completes before the child executes. Verified by reading the write order in the captured state pair |
| A9 | the child's definition is edited between W2 and W4 | the hand-off verb refuses `subrun-graph-drifted`: `RUN-FAILED: subrun-graph-drifted`. The parent copies nothing from an interface the child never froze. With the child's definition put back, a resumed parent adopts the child; nothing re-freezes either run |
| A10 | a cockpit child raises a gate before the daemon has written `driver.session` | a pending gate with no session holds back **every** session's writes, so the parent's next write would not land — the protection is the write order: every parent write is finished before the turn ends, so there is no write left to hold back. A re-driven parent treats a child pending with no session as non-terminal, re-prints the marker and ends, and **never** writes the child's `driver.session` itself. If the window persists the operator answers the child's gate directly, exactly as for any other pending run |
| A11 | the parent stops or fails while a cockpit child is frozen but **not yet adopted** | the child is an ordinary frozen run: the sweep still adopts it and it runs to its own terminal status with a dangling parent link. The engine deletes nothing — a frozen run an operator can drive by hand is not garbage to collect |

---

## Making a workflow child-capable

Seven steps, and none of them touches the engine. A second child-capable workflow is a definition
change and a companion paragraph.

1. **Declare the input.** Add `embedded: {type: bool, required: false, default: false}` to
   `inputs:`. The engine supplies it at the child freeze; an operator never types it.
2. **Guard the closing node.** Put `when: "!${inputs.embedded}"` on the node that exists only to
   tell an operator the run is over, and on anything else with no meaning for a parent.
3. **Declare the interface.** Add a workflow-level `outputs:` block naming, by key, every artifact
   and value a parent may read. A key a parent cannot see does not exist to it. An entry naming
   a node the base definition never declares is a hard error — the author's own mistake, both
   halves in one file. An entry whose node an *overlay* or a *profile* disables is not: it warns
   `exposed-output-disabled:outputs.<kind>.<key>:<node>` and the entry is dropped from the
   canonical block, so the graph never exposes a key no node can produce. That block then has
   fewer keys and hashes differently, which is the freeze telling the truth about a narrower
   interface — see step 6.
   **A node cannot be replaced under the same id.** The split above is about a node going
   *absent* — an overlay removing what the base could not have anticipated. An overlay that
   disables a node and adds one under the same id is refused, so no replacement ever takes over
   the interface the base exposes through that node. When a variant needs a different node
   there, expose less in the base, or make the variant a definition of its own.
4. **Make every node driver-capable.** Either a minute's verification or the bulk of the seven
   steps, depending on where the workflow starts — nothing else here is close, so find out which
   before planning the change. The requirement is per node: every question a node asks *inside
   itself* must name, in its own prose, the answer a run with nobody to ask takes, because a child
   under a cockpit or dispatch driver is never asked one. Read each node in turn and look for a
   question with no such answer named; a workflow that has none is already driver-capable and this
   step is a read. A question that genuinely needs an operator gets no default: it moves to a gate
   node, which the child suspends on in its own Run view. Leave one unnamed and the node answers it
   unobserved — and the parent adopts, as an outcome, a run that decided something nobody saw.
5. **Keep the exposed values flow-safe and short** — no newline, no quote, the bare charset
   preferred. A value is a handle; the detail belongs in an artifact.
6. **Expect the recorded identity to move, then regenerate the diagram.** The `outputs:` block is
   part of what `graph_hash` covers — unconditionally, so a definition that declares nothing
   hashes differently than it did before the block entered the envelope — and a definition that
   declares an interface is no longer the one that declared none: the hash changing is the freeze
   telling the truth about a changed interface, not damage to undo. The same holds for a run
   whose overlay or profile dropped an exposed entry: fewer keys, a different hash, by design. Regenerating the rendered diagram is a step of its own rather
   than part of declaring the block — it rewrites generated files, and may be batched with any
   other definition change in flight. What must not be deferred is the declaration: a diagram
   regenerated before the block is added records an identity no run will ever freeze.
7. **Say so in the companion, only where the workflow differs as a child.** When a step behaves
   differently with `embedded` set beyond the guard, give the companion an `## Embedded mode`
   section saying how; the guard, the `outputs:` block and the input already say the rest.

A workflow that stays standalone, or runs as a child the same way it runs alone, needs no such
section.
