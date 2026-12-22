# Mockup studio workflow — node prose

The node-by-node companion to `mockup-studio.yml`. The engine executes every
`direct:` node from the section below that carries its id, and hands the
per-node context in `with:` to whatever the node names. The workflow draws one
new version of a set of UI mockups in a single turn and asks nothing.

## `turn`

**Does.** The groups are drawn by agents: a turn that sends four screens or more in two groups or
more dispatches one `maister:mockup-screen-drawer` agent per group through the `subagent` tool, as the
skill's step 4 says; this session never draws those groups itself. Invoke the skill with the `with:` values, `areas` among them, and
`record` set to `<this run's task directory>/turn-result.json`, taken from
`run-context`.
**The `fidelity` in `with:` is passed only when the run named one.** The
definition fills in `sketch` for a run started with none, so `with:` always
shows a fidelity. When the run's inputs (`orchestrator.options.inputs` in the
state file) list no `fidelity`, pass the skill none: the turn then carries on
at the fidelity of the version it builds on, and a note on a prototype draws
the next prototype. On a first turn that is `sketch` all the same.
**`context` is a folder of source material**, a path read from the project
root. The turn reads it for what the screens show and say, images and PDFs
included, and changes nothing in it. A folder that does not exist is skipped,
and the turn's notes say so in the skill's own sentence (its *Turn inputs*,
the `context` row); the version is drawn all the same.
**`clickable` makes a direction clickable.** It is the `<area id>/<option id>` a prototype turn
links its version to, and `against` names the version that option is drawn in; the run passes
`fidelity: prototype` with it. The skill writes it into the version's `.turn.json`, and the
version it draws is shown only beside that option: it never becomes the latest, and the next turn
builds on `latest` unless it names another. Absent, the turn draws a version of its own as before.
Record the node values from the `values` block `finish` prints, verbatim. As
the closing node, call `run-complete` and relay its `missing-artifact:` and
`missing-companion:` lines.

A terminal run ends on the skill's closing message, followed by the command
that draws the next version:
`/maister:mockup-studio --turn "<note>" --task=<folder>`, with `<folder>` the
target root relative to the project root — `task_path`, or this run's record
folder when `task_path` is absent — and `--subdir=<output_subdir>` added when
`output_subdir` is not `analysis/mockups`. On a `mockup-studio` record folder
that command starts a new run with this folder as its `task_path`, so the next
turn is recorded in a record folder of its own.

No close-out while a choice is held: when the freeze recorded
`orchestrator.classes_questions`, this node runs `gate-brief --node=held-approval` before its
closing patch and before any close-out, as the engine's `references/gates.md` § *Ending a dispatched run* says, and
closes as that section's outcomes direct.

**Under a dispatch driver, publish the close-out through the outbox close-out
verb once the closing patch has recorded the run finished** — the summary the
seed's close-out contract asks for, carrying the version, the changed slugs
and the gallery path. The engine refuses a dispatched run that reaches its end
with no close-out in the outbox (`RUN-FAILED: closeout-unpublished`). A commit
the task or the seed asks for goes between the closing patch and the close-out
and never ends the turn: the close-out and `run-complete` follow in the same
turn, even when the commit's hooks or tests take a while. The driver's rule
on committing the run's files wins
(`references/gates.md` § *Ending a dispatched run*). Under a terminal
driver there is no outbox, and the skill's closing message is what the user
gets instead.

**Writes.** The sanctioned writes outside the run folder: the target
`<task_path>/<output_subdir>/`, and the grounding pack when the turn built it
or added a reference to it. A turn never refreshes a stale pack: it draws on
its pages as they are, and its notes name the stale pages it drew on.

**Summary.** The headline names the version and what it holds, then the page
to open: for example "v003 of the mockups — 2 of 5 screens changed: the board
and the card editor; open
.maister/tasks/mockup-studio/2026-12-03-board/analysis/mockups/versions/v003/index.html",
or, for a written version, "v004 of the mockups — the written scope, 2 of 4
sections changed; open
.maister/tasks/mockup-studio/2026-12-03-board/analysis/mockups/versions/v004/index.html".
The page is the turn's `gallery` under its `task_path`, so the path reads from
the project root. It comes last, as what the reader opens, and the folder is
never what the headline is about: the engine's `references/node-summaries.md`
§ *In the words of the reader* holds the rule. Each `degraded` reason goes in `risks` as `open`.
A `reference-missing` risk names each screen drawn without its current screen.
A fault the last look saw goes in `risks` as a follow-up, never into the node's
values or `turn-result.json`.
When the turn published an HTML version, the step closes only after the turn's
`capture --check` has printed for that version. With every screen pictured,
`summary` says nothing of the pictures. When the check counts a screen as not
pictured, one `followup` risk says in plain words how many screens have no
picture in the gallery and the check's reason, and names
`/maister:mockup-studio --capture` as the way to take them. The count of
pictures taken and copied never goes into `summary`, and no other reason is
given for a missing picture.
The note to commit the grounding pack, and the note to run `--ground`, which
names the stale reference pages the turn drew on, go in as `followup` — the commit note only when `git status --porcelain -- <grounding>`
lists a path under the pack now, never carried over from an earlier turn.
