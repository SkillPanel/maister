---
name: maister:mockup-studio
description: Draws one new version of a set of UI mockups per call — a turn — under a folder it is given, as HTML with a gallery, as terminal ASCII or as a written scope, bound to the project's design language. Asks nothing, under any driver; run it again with the same folder for the next version.
user-invocable: true
---

# Mockup Studio

One call is one **turn**: it takes a note and a version to build on, writes exactly one new
`versions/vNNN/` under `<task_path>/<output_subdir>/`, refreshes the flat latest view beside it,
and returns. It asks nothing — not which format, not whether the screens are right. Whoever wants
another round runs another turn; a caller's own gate is where a person approves or revises. The one
question in this skill belongs to a person's own `--ground` command, before a full rebuild
(`references/grounding-pack.md` § *The ground entry*), never to a turn.

The bookkeeping is code. The model writes the turn's input, `vNNN/.turn.json` (and, for an HTML
sketch, the version stylesheet and a file per screen; for a prototype, `vNNN/prototype.html`); the scripts allocate the version, render the pages and the
gallery, write every manifest and index, refresh the flat view, and write the shell that lists every version with its data. Every shape a script writes is
in `<plugin root>/skills/mockup-studio/references/turn-contract.md` § *Layout*, § *The input file*, § *The written scope* and § *The files a turn writes*.

The skill runs in the main agent: it dispatches the ASCII agent and, to build a missing grounding
pack, the pack builders, and its look pass drives whatever browser tool the session has. So does `finish`, which opens the gallery (step 6): no subagent runs
it, and the ASCII agent only writes its document.

---

## Which entry a call is

| The call carries | Entry | What happens |
|---|---|---|
| A node's `with:` values together with the `run-context` output | **Node mode** | One turn. It never hands off to the workflow engine and never reads flags, whatever the values hold. With no `task_path`, the turn writes under the task directory `run-context` names |
| The same named values from another skill, or from a running workflow node's own prose, with `task_path` set | **Inline call** (quick-design, product-design's convergence) | Handled as node mode with no `run-context` and no `record`, so no run record is written. It never hands off. `task_path` is required: without it, say so and write nothing |
| Flags or bare text, typed by a person | **Terminal entry** | *Terminal entries* below, read before any step of *The turn*: most typed turns hand off to the workflow engine there and run no step in this session |

Only a call made of flags or bare text is a terminal entry.

---

## Turn inputs

Node mode takes these from the node's `with:` values and `run-context`; an inline call passes them
by name; a terminal entry builds them from its flags.

| Input | Meaning |
|---|---|
| `task_path` | The target root. Absent: the task directory `run-context` names. Required when there is no `run-context` |
| `output_subdir` | Relative to `task_path`. Default `analysis/mockups` |
| `note` | The person's words for this turn. On a caller's re-run, the revise note from `prior-context` |
| `against` | The `vNNN` to build on. Absent: the latest, which is never a clickable version, or none on a first turn |
| `scope` | Comma-separated slugs to change or add; the rest carry over. Absent: decided from the note. Ignored for a written turn, which has no screens |
| `fidelity` | `sketch` or `prototype`. Absent: the fidelity of the version the turn builds on, which `begin` prints as `against_fidelity`; `sketch` on a first turn |
| `format` | `html`, `ascii` or `scope` (a written scope); *Format and fidelity* below |
| `brief` | Context for the screens — never pasted ticket text |
| `existing` | The screens the product already has that this turn changes: each by the name the product shows for it, with a source file when the caller knows one and the turn's screens that change it. A minimum, never the whole list: the turn adds every other existing screen its pages draw (step 1) |
| `grounding` | The pack directory, relative to the project root. Default `.maister/docs/design-context` |
| `areas` | A decision areas file (`<plugin root>/skills/workflow-engine/references/decision-areas.md`). A relative `areas` is read from the project root; a caller's relative `decision_areas`, which is read as `areas` when `areas` is absent, from the task path. Absent: the screens are listed ungrouped. The turn groups the screens it draws under the file's areas and options (step 4) |
| `context` | A folder of source material for the screens; a relative path is read from the project root. It is read as context, images and PDFs included, and never changed. A folder that is not there is skipped, and the notes say "The context folder `<path>` was not found, so the turn read no source material from it." That is not degradation and adds no degraded code |
| `clickable` | `<area id>/<option id>`: the option of `against` a prototype turn makes clickable, an option of `against`'s manifest `areas`. It needs `fidelity: prototype` and `against`. Absent: the turn draws a version of its own (step 4, *prototype*) |
| `emit_index_rows` | Default `false`. When true, `finish` writes the screen and component rows to `<task_path>/analysis/design-context/INDEX.md` |
| `record` | The path of a `turn-result.json` to write. Only the `mockup-studio` workflow's node passes it |

Any other key a caller passes — `gap`, `scope_clarifications`, `design_index`, `feature_spec`,
`design_context`, `work_context` — is read as context for the screens: what they must show and what
they settle. A key naming a folder that does not exist is skipped, and a folder of source material
is read, images and PDFs included, and never changed.
**`iteration` is retired.** A caller still passing it gets the note "`iteration` is retired and was
ignored: each call is one turn", and nothing else changes.

### Format and fidelity

The format is the first of: the `format` input (or `--format`); `mockup_format` in
`.maister/config.yml`; `html`. The config read is guarded: `mockup_format` takes html or ascii, so
any other value counts as `html`, with the note "`mockup_format` takes html or ascii; `<value>` was
read as html". A written scope is asked for per turn, never by the config.

A written scope is the format of a turn that settles what is in and out of scope in words, with no
screens: it is always a sketch, takes no grounding pack and runs no look pass. `fidelity: prototype`
with `scope` runs as `sketch`, and the notes say so.

A prototype is HTML: `fidelity: prototype` with the `ascii` format runs as `sketch`, and the notes
say so. A prototype also needs Node, which the export runs on.

**No browser tool is not degradation.** HTML is still written. The notes then carry the no-browser
line that `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at='skills/orchestrator-framework/references/browser-tools.md § When there is none'` prints, with the step named as "the mockup look pass", and the hint that the turn opens
`versions/vNNN/index.html` in the default browser for a person at the terminal, and otherwise to
open it by hand or to run again with `--format ascii`.

---

## The turn

The steps say what each one does; the references say how.

**A turn that publishes an HTML version ends at `capture --check`, not at `finish`.** `finish`
publishes the version; the pictures step (step 7) is still the turn's own work, in node mode, in
an inline call and in a terminal turn alike, whatever the step or the skill that called the turn
does next. A caller's step closes after it, never between the two.

1. **Resolve** the target root `<task_path>/<output_subdir>`, the format and the fidelity, and
   capture the clock once (`date -u +"%Y-%m-%dT%H:%M:%SZ"`). Check that Node 20 or newer runs; when
   it does not, the turn takes *The no-Node path* below instead of steps 2–6. A written turn goes
   on to step 3. Settle too which **existing screens** the turn changes: the `existing` input, and
   with it each screen the product already has that the note, the brief and the context say a
   page of this turn changes or draws, even in part. **The input is a minimum, never the whole
   list**: a caller names the screens it knows of, and an option that reaches a second screen is
   for the turn to find. A screen the product does not have yet is new, and is none of them.
2. **Ground.** Run
   `node <plugin root>/skills/mockup-studio/scripts/turn.mjs ground-status --pack=<project root>/<grounding> --root=<project root>`,
   `<grounding>` the input above, with `--existing=<names>`, the existing screens the turn changes,
   comma-separated, when step 1 found any; the verb takes no other flag here.
   - `missing`: build the pack, as `references/grounding-pack.md` § *Building afresh* says, and use it. The note is
     "Built the grounding pack at `<path>`; commit it so later turns and machines reuse it."
     Every entry builds it — node mode, an inline call, a terminal turn — whatever the project
     or the turn looks like: a project with little or no UI yet, a sketch, a small scope or a
     throwaway comparison is no reason to skip the build. The pack then holds what the codebase
     offers, however little, and a reference page for each existing screen the turn changes.
   - `stale`: use it as it is and record it stale. A turn never refreshes the pack: a source's
     bytes change far more often than what a page shows, and only `--ground` checks which of its
     changes show before it draws a page again. When `existing.stale_pages` names pages, the screens
     the turn changes are drawn on them as they were sealed, and the note is "Drew on stale
     reference pages: <their titles>; run /maister:mockup-studio --ground to check and refresh
     them.", with "<n> other reference pages are stale too." after it when the pack has stale
     pages the turn did not draw on. When the turn drew on no stale page, the note is "The
     grounding pack is stale (<reasons>); run /maister:mockup-studio --ground to check and
     refresh it."
   - `fresh` (also with `schema-newer` alone): use it.
   - Building was tried and failed, or `grounding-malformed`: draw from the codebase
     alone, with the degraded code `grounding-unavailable` and a null digest; for a malformed
     pack, the note says to run `--ground`.
     A turn that did not try to build a missing pack never records
     `grounding-unavailable`. With no pack there is no reference either: each existing screen the
     turn changes is `reference-missing`, and its source files are still read before it is drawn.

   Then read the pack and the standards by `references/grounding-pack.md` § *The per-turn read*,
   and add one note line naming what the screens were bound to.

   **Every existing screen the turn changes gets a reference before it is drawn.** For each name
   the last `ground-status` left in `existing.unmatched`, look first at the `references` it
   printed: a page that pictures the screen under another name is its reference, and the turn
   names the screen by that page's slug from then on. Otherwise the pack pictures no such screen:
   find the files that produce it in the project and add its page to the pack, as
   `references/grounding-pack.md` § *Adding one reference* says, under a slug made from its name.
   The note is "Added the reference `<slug>` to the grounding pack; commit it." A `source-changed`
   refusal means a source of that page is already recorded and has changed since the seal: delete
   the page written for the screen and the pack's `.reference.json`, draw the screen from its source files as `reference-missing`,
   and add the note "Drew <the screen> without a reference page: a source it shares with the pack
   changed since the seal; run /maister:mockup-studio --ground, then add the page on a later
   turn." A screen that cannot be found in the project, cannot be harvested, or whose page the pack still refuses
   gets no page and is `reference-missing`. A missing page is never a reason to draw a screen from
   its name alone. The digest the turn records is the pack's last: the one `ground-add` printed,
   when it added a page.

   A written turn skips this step and the per-turn read: it records a null digest, not stale, with
   no degraded code, and adds one note line saying the written scope used no grounding pack.
3. **Begin.** `turn.mjs begin --task-path=<task_path> --subdir=<output_subdir>`, with
   `--against=<against>` when one was given, `--pack=<project root>/<grounding>` when the turn uses
   a pack, `--existing=<names>` as in step 2 and `--record=<record>` when `record` is set. It prints the new `version`, its `version_dir`, the
   `against` it resolved, that version's `screens`, `against_scope` (the absolute `scope.md` of
   `against` when that is a written version, else null, whatever this turn's format),
   `against_fidelity` (the fidelity `against` records, null on a first turn: **a turn given no
   `fidelity` carries on at it**, so a note on a prototype draws the next prototype, never a
   sketch in its place), `references`
   (the pack's page for each existing screen the turn changes and for each of `against`'s screens
   built from one, with its `file`), `unreferenced` (the existing screens with no page), and `shell_browser`: the shell browser tool on
   this machine, found by the probes of `browser-tools.md`, or null. It also makes the drawing
   folder `.draw/` in the version folder, `draw_dir`, and seeds the version stylesheet
   `stylesheet`, `vNNN/style.css`, from `against`'s when that is an HTML version;
   `stylesheet_seed` says where the seed came from (`style.css`, `.mockups.json` or `pages`), null
   when there is no file. A refusal from `begin` is not degradation:
   no version is written, and the turn ends with the refusal's message — in node mode the node
   fails with it. **`turn-unrecorded` is the sign of a turn started the wrong way**: the folder is
   a `mockup-studio` record folder and no run records this turn. Nothing was written, so there is
   nothing to undo: a typed turn goes to the workflow engine as its row of *Terminal entries* says,
   and no step here is run in its place.
4. **Draw the screens** into the version folder — or, for a written turn, the scope.
   - **A screen that changes an existing screen starts from that screen.** Read its reference
     page, the `file` `begin` printed, and draw the screen as that page with only the change the
     note or the option asks for: the same frame, the same sections in the same order, the same
     copy and states, and nothing else added, moved or left out. The screen records `existing`,
     the screen's name, and `base`, the reference's slug. A screen whose existing screen is in
     `unreferenced` records `existing` alone and adds the degraded code `reference-missing`; the
     notes name it as drawn without the current screen, and neither its title nor its
     notes line call it the current one. A new screen carries neither key.
   - **A page shows one screen, and a page that draws an existing screen records it.** A page
     that draws a screen the product has, even in part, records that screen's `existing` and
     `base`, whichever screen the note or the option is mainly about. So an existing screen an
     option also changes is a page of its own, under the option's slug followed by the screen's,
     drawn from its reference as above: never a fragment of it under another screen's page,
     where it would have no reference and record none.
   - **A phone version is a screen of its own.** A screen the turn sends gets one when the request
     asks for a phone, mobile or responsive layout (the note, the brief or the context), or when
     the pack records the product as responsive (`references/grounding-pack.md`, *The per-turn
     read*) and the request does not ask for the desktop layout alone. Otherwise none is drawn,
     and a screen carried over is never given one. The phone screen is laid out at 390 wide, with the
     shell as the product shows it at that width, under its own slug and a title that says what it
     is, and its screen names that slug in `phone` (`references/turn-contract.md` § *The input
     file*). In an HTML sketch the phone screen is `{slug, title, from: <desktop slug>}` and draws
     no markup of its own: it takes its screen's, laid out for the width by `@container` rules in
     `style.css`. It shows what its screen shows: the same sections in the same order with the same
     copy, laid out for the width. **A phone screen of an existing screen starts from the same
     reference** as its screen, and records the same `existing` and `base`. A turn that changes a
     screen with a phone version changes both, unless the change does not show at that width.
   - **A state or an option that differs from another screen in one part is derived.** In an HTML
     sketch its entry takes the other screen with `from` and lists `replace` regions, and the
     screen drawn whole marks each region with `data-region`: `references/drawing.md`, *Derived
     screens*.
   - When `begin` printed an `against_scope`, a screens round reads that scope as what the screens
     must show; nothing carries over from a written version. Otherwise carry `against`'s screens forward unless the note or `scope` changes them: send only the
     screens whose markup changes or that are new. Remove a screen only by listing its slug in `drop`.
     A turn that only drops screens and carries the rest publishes a version with nothing drawn:
     `groups` is `[]`, and the version holds the carried screens.
   - **A change to the shared style alone sends no screen and starts no drawer:** edit
     `style.css` and run `finish`; every carried screen takes the new stylesheet and is marked
     restyled, never changed. No drawer is ever pointed at an earlier version's `.draw/`, which
     publishing removes: a drawer that changes an existing screen reads its `against` page.
   - A changed screen keeps its slug from `against`. An HTML sketch names every screen's slug; an
     ASCII screen may leave it out and gets one from its title. Slugs are lowercase words joined by
     single hyphens; `index` and `prototype` are reserved.
   - **sketch:** with the file tool, write `style.css` first, then each group's markup and entry
     files under `.draw/`, then `vNNN/.turn.json` with `groups`, as `references/drawing.md` says.
     `.turn.json` holds the note, format and fidelity, `against` exactly as `begin` printed it,
     `scope`, the grounding digest and staleness, `groups`, `drop`, any degraded codes and the
     notes, and `areas` when the turn was handed a decision areas file, and no screens. The keys of
     every file are in `references/turn-contract.md` § *The input file*.
     - **`areas`** is the list the file's areas make, in the file's order: each area as its `id`
       and its `area` as `title`, and under it each alternative that has at least one screen in
       this version, as its `id` and `title`, its `description` as `line`, word for word,
       with the slugs of the screens that draw it, in order.
       **One matching rule settles every slug:** match the longest area id, then the longest
       alternative id of that area. A screen whose slug starts with an area's id and matches no
       alternative is an option asked for midway: list it under that area, its option `id` the
       rest of the slug after the area id and its hyphen, and its `title` the screen's title. A
       phone version is never listed; it is the Phone side of the screen that names it. The
       file's `recommendation` is never copied, and nothing marks an option as recommended or
       chosen. A turn handed no file writes no `areas`, also when the version it builds on has
       them; `finish` gives a clickable version that sends none its `against`'s. The script checks the list at `finish`; do not repeat its checks here.
     - **A drawn direction is an option of the areas file's direction area drawn as several
       screens**: the area that carries `directions: true`, each of its alternatives a direction.
       A direction is drawn whole, a screen for each part the brief names, its slugs
       `<direction id>-<screen>`, so the matching rule above reads a direction's slugs by its
       direction id alone. Its option takes the alternative's `title` and its `description`,
       as any option does: the gallery's card shows that line. A next version's `areas` are made
       from the areas file the turn is handed, the carried directions with the new ones, so a
       version drawn for more directions lists every direction of the file handed in.
     - **A file that is not there** writes no `areas` and no note: a caller may pass the path of
       a file its run recorded as absent. **A file that is there but cannot be read** writes no
       `areas`, and the turn's notes say "The decision areas file `<path>` could not be read: the
       screens are listed ungrouped." Neither is degradation and neither adds a degraded code.
   - **The groups are drawn in parallel**, once `style.css` is written, as `references/drawing.md`
     § *The group plan* says: at most six groups, the smallest neighbouring ones merged. A turn of
     fewer than four sent screens, or of one group, is drawn in the main session. Otherwise
     dispatch one `maister:mockup-screen-drawer` agent per group with the Task tool, with the
     model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:mockup-screen-drawer --host=claude`
     prints just before (inside a workflow run add `--state=<run's orchestrator-state.yml>
     --node=<the node under way>`), several calls in one message.
     <!-- claude-code -->
     Each drawer call runs in the foreground, never in the background, and so it
     carries `run_in_background: false`. A host that runs it in the background anyway is waited
     for by its completion notice, and `finish` never runs while one is out. The field is set
     explicitly: left unset, the host may start the call in the background, return at once and
     let the turn end while groups still draw.
     <!-- /claude-code -->
     <!-- copilot
     On this host each drawer is one `task` call in its sync mode, never in the background, and
     every group's result is awaited before `finish`.
     -->
     <!-- codex
     Every group's result is awaited before `finish`: wait for each agent the turn started.
     -->
     <!-- agy
     A dispatch returns at once and its result arrives as a later message: wait for every group's
     result message, and then run `finish`. The turn goes on until `finish`.
     -->
     <!-- opencode
     A dispatch returns at once and its result arrives as a later message: wait for every group's
     result message, and then run `finish`. The turn goes on until `finish`.
     -->
     No drawer is ever resumed, and the turn waits until every dispatched group has returned. A
     group that failed, or left a screen without its markup, gets one fresh dispatch whose prompt
     says "the files already there are kept; draw the rest", and then the main session draws what
     is still missing; a screen that still cannot be drawn records `incomplete`. A `partial` return,
     and a drawer's problem the turn must know of, is a notes line, "Drawn in part: `<group>`:
     `<the problem>`". Where no agent can be dispatched, the main session writes the same files,
     one group after another.
   - **scope:** write `vNNN/scope.md` by the grammar in `references/turn-contract.md` (*The written
     scope*): the first round has no marks, and a round on a written version starts from the
     earlier scope, `against_scope`, with its marks removed, and marks each difference. Then write
     `vNNN/.turn.json` with no screens: the note, `format: scope`, `fidelity: sketch`, `against`
     exactly as `begin` printed it, `grounding: {digest: null, stale: false}`, the notes and
     `degraded`. The notes say that a requested prototype ran as sketch, and that a `scope` slug
     input was ignored, when either happened.
   - **prototype:** write `vNNN/prototype.html` by `references/prototype-page.md`, then run
     `frames.mjs export --version-dir=<version_dir>`. On success, `.turn.json` carries no screens.
     On a refusal, map it (`render-touches-dom` to the degraded code of that name, every other code
     to `render-failed`), write sketch screens drawn from the same scenes as `style.css` and
     `.draw/` files, with `groups` in `.turn.json`, set `fidelity: sketch`, delete any
     `.frames.json` left in the folder, and keep `prototype.html`.
     **A prototype turn that makes a direction clickable** — given `clickable` — writes `clickable`
     into `.turn.json` beside `fidelity: prototype` and `against`, the two exactly as the input
     and `begin` give them: `<area id>/<option id>`, an option of `against`'s manifest `areas`.
     The working page draws that option alone. `finish` links the version to the option, as
     `{version, area, option}` in its manifest and its index entry, and refuses
     `turn-file-malformed` a link with no prototype, no `against` or no such option. The exported
     screens keep their slugs from `against`, and with them their phone screens; a turn that sends
     no `areas` keeps `against`'s groups. A screen the working page renders with the same title and the same
     content — its visible text and the values of its `alt`, `placeholder`, `value`, `aria-label`
     and `title` attributes, whatever its tags, classes and styles — is marked restyled when its
     markup or styles differ, never changed, and each keeps its notes line. A clickable
     version never moves the index's `latest` and refreshes no flat view: the shell shows it only
     beside its option, and the next turn builds on `latest` unless it names another. A
     clickable turn that falls back to a sketch leaves `clickable` out of `.turn.json`, and its
     notes say the direction could not be made clickable.
   - **ascii:** dispatch the `maister:ascii-mockup-generator` agent with the Task tool, with the
     model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:ascii-mockup-generator --host=claude`
     prints just before (inside a workflow run add `--state=<run's orchestrator-state.yml>
     --node=<the node under way>`). Its `Output Target` is the absolute
     `<version_dir>/ascii-mockups.md`; pass `against`'s `ascii-mockups.md` when `against` is an
     ASCII version, or `against_scope` when `against` is written, the note, the scope, the context, what the pack bound, the reference page of each existing screen the turn changes, and which screens get a phone version. Write `.turn.json`
     from what it returns: each screen marked changed, with its slug, title and description, its
     `existing` and `base` when it changes an existing screen, its `phone` when it has a phone
     version, and every slug it left out in `drop`.
   - **A screen says what it shows in its `notes`**, one line of plain text. Component-reuse hints
     go in the turn file's `reuse`, a line each, for the version as a whole; a turn that sends no
     `reuse` keeps the list `begin` printed. Annotations are no longer the place for either.
   - **A clickable element that leads to another screen is a plain link** to `<slug>.html`, which
     resolves the same in the version folder and in the flat copy. **Carried `data-screen`
     links:** when a turn sends a screen whose carried markup holds `data-screen="<slug>"`, it
     writes each as a plain link in the markup it sends; a screen it does not send is carried as
     it is, its `data-screen` elements do nothing, and no script rewrites carried markup.
   - **A screen's own markup uses none of the ids `still`, `mockup-container` and
     `mockup-content`**: the page holds the first and the renderer adds the other two.
   - Screens are **user-facing**: one per view the note and context imply, each titled for what it
     shows ("Add allergy form", never "Dashboard") — never requirements, and never architecture,
     data-flow or entity diagrams. **A note on the design is never drawn as text on a screen**:
     where focus moves, what a key does or what happens after a click goes in the screen's
     `notes`, or a scene's `behaviour`. Before `finish`, read the visible text of each screen this
     turn sends or carries from a version of this run, and redraw one that shows such a note. The pack's tokens are used by their real names, and each
     screen's html carries the pack's shell around its content: the renderer adds only the page's
     container, never the app's header or page width. With no pack, pick a plain visual
     direction that fits the product: no cream or off-white background, italic accent words in
     headings, numbered "01/02/03" labels, monospace labels or pill buttons unless the context asks.
   - **A screen draws what the design holds.** A screen shows only the fields — the values, columns, labels and per-item details — that the note, the context, the decision areas, the design or specification documents the turn was given, the data model they name, or the grounding pack's reference pages and strings name; a field the design rules out is never drawn, even where the product's other screens show one. A field a screen cannot be read
     without that none of them names is drawn as an assumption: the screen's notes line ends
     "Assumed: `<field>`", and the turn's `notes` carry one line per field, "Assumed on `<slug>`:
     `<field>`, which the design does not name" — that form and no other, for a column, an action
     column or a setting as for a value. The drawers' and the ASCII generator's `assumed` lines go
     there, and a screen this session draws follows the same rule. A drawer's prompt gives the note
     and the design as written: it never calls a field named, grounded or "not a data field", and
     never settles a value the design leaves open, which the drawer then draws as an assumption.
     Before `finish`, this session holds each screen's fields and columns to the note, the design
     and the data model, and writes the line for any none of them names that no drawer returned.
     The turn's notes are what the person approving reads: the closing message prints them, and a
     caller's summary carries them.
   - A screen the note asked for that could not be drawn adds the degraded code `incomplete`, and
     the notes name it.
5. **Look and fix** — one pass, HTML only (never for a written turn), and only when the session has a browser tool. A
   `shell_browser` that `begin` printed is one, used through the shell, whatever the session's
   tool list shows; when it is null, the session's own browser tools decide. Without Node, run the
   two probes of `browser-tools.md` by hand first. **Make one real call before deciding there is
   no browser:** a tool that is listed, or a `shell_browser`, is tried with one real call (an
   `open` of the first page). A call the session refused outright is recorded as a refusal, not
   as no browser tool: the look is skipped, and the notes say so below. A call that ran and failed
   is not a refusal (`references/visual-companion.md`, *The browser calls of the studio*):
   - run `turn.mjs finish --preview` with the same flags as step 6, minus `--index` and `--record`.
     A `warnings` entry it prints is settled now. `base-missing`: each screen it names gets its
     `base`, or the turn records `reference-missing` and names the screen in the notes.
     `existing-missing`: each screen it names is titled or named as a reference of the pack and
     records no `existing`, so it gets its `existing` and that reference as its `base`, redrawn
     from the reference page when it was not drawn from it; or, when it is a new screen that only
     shares the name, the notes say so. `stylesheet-drift`: a carried screen it names uses a rule
     `style.css` added, changed or removed against `against`'s stylesheet; it takes an added or
     changed rule and is restyled, and keeps a removed one as it had it, so the change is kept on
     purpose or the rule put back — never settled by sending the screen. `style-override`: a group's
     `<group>.css` redefines a selector `style.css` defines, which changes every other group's
     screens too, so the rule moves into `style.css` on purpose or goes under a class of the
     group's own. `draw-file-unread`: a file under
     `.draw/` that no group read, a group left out of `groups` or a screen out of its group file,
     is listed where it belongs, or the notes say it was dropped;
   - look at the changed `versions/vNNN/<slug>.html` pages, each alone: every one in a turn with
     a few, and in a turn with many at least those the floor below names. Never open the gallery
     page, which during a preview is a plain list with no hand-over. They are opened by path under the per-turn local server (`references/visual-companion.md`) when the tool is
     `shell_browser`, which refuses `file://`, so start the viewer before its first call; another
     tool opens them by `file://` when it allows it, and otherwise under the viewer too. Never the
     viewer's own address, which serves the shell with the previous latest while this version is
     only a preview. When drawing agents drew the groups, set at least one page of each group side
     by side: each group was drawn apart from the others, and only together do they show whether
     they still read as one product;
   - for a changed screen with a `base`, look at `versions/vNNN/base/<base>.html`, the copy of
     its reference the preview keeps, beside the screen's own page: take a screenshot of each and
     compare the frame, the sections and their order. **The floor, whatever the turn's size, is
     one such pair for each distinct `base` among the changed screens**; a turn with a few
     screens opens every pair. Whatever the real screen has that the sketch lacks, other than
     what the change itself removes, is put back before `finish`, in every changed screen built
     from that base. A phone screen is compared on its sections and their order alone, since its
     frame is the narrow one;
   - fix what looks wrong in `style.css` or the group's files under `.draw/`, never in
     `.turn.json`, then preview once more at most. A fix keeps the app's
     frame (its header, navigation and page width); a frame a screen drew twice loses only its
     inner copy;
   - keep the browser tool's own output, and any screenshot taken to look at, in the scratch
     directory `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at='skills/orchestrator-framework/references/browser-tools.md § Which tool'` names for the tool in use, never the system temp
     directory; a `shell_browser` takes its folder from `references/visual-companion.md`
     (*The browser calls of the studio*) instead.

   The notes record what was opened, as counts and slugs, and what was fixed: how many of the
   changed pages and which, and the base copies by their slugs, "base copies opened: none" when
   none was ("Looked at 3 of 22 changed pages (list-star, list-pin, summary-count); base copies
   opened: todos"). With no browser the line is "no browser tool: pages not looked
   at" — only when `shell_browser` is null and the session has no browser tool of its own. When
   the one real call was refused, the line says the pages were not looked at because the browser
   call was refused, and names the refused command ("browser call refused: pages not looked at
   (`<command>`)").

   **A screen built from a reference is compared with it whether or not a browser looked.** With
   no browser tool, and for an ASCII turn, read each such screen beside its reference page, the
   `file` `begin` printed, and compare the same three things in the markup; put back what was
   dropped, and say in the notes that the comparison was made without a browser. A screen whose
   pair a browser did not open is compared the same way, after it is drawn.

   **The notes call a screen compared only when it was**: its base copy was opened beside it, or
   its markup was read beside the reference page after it was drawn. Reading the reference before
   drawing is not a comparison. Of any other screen built from a reference the notes say, by its
   slug, that it was not compared, and they never say of a set of screens that it was compared
   with its references when only some were.
6. **Publish.** `turn.mjs finish --task-path=<task_path> --subdir=<output_subdir> --version=<vNNN>`,
   with `--index=analysis/design-context/INDEX.md` when `emit_index_rows` is true,
   `--record=<record>` when `record` is set and `--pack=<project root>/<grounding>` with
   `--root=<project root>` when the turn uses a pack. A changed screen drawn on a stale reference
   page records `base_stale`, and the gallery names that page in the screen's notes. It publishes the version, refreshes the flat view, writes the shell and its data,
   `viewer-data.js` and `index.html`, in the folder's root, for every format; a preview writes
   neither. It then writes the rows and the record, and prints the turn result with a `values` block.
   Publishing an HTML version, it also prints `pictures.due`, the pictures the version declares:
   the turn is not over, and step 7 comes next. A `warnings`
   entry it still prints was not settled at the preview, and the close names its screens: for
   `base-missing`, screens that change an existing screen and name no reference, for which the
   version records `reference-missing`; for `existing-missing`, screens named as a reference of
   the pack that record no existing screen. A refusal is
   recovered by its row in `references/turn-contract.md` § *Refusals*, printed with
   `--at='skills/mockup-studio/references/turn-contract.md § Refusals § <code>'`, and `finish` run again — except a
   `folder-unwritable` that says the version is already published, which is never finished twice.

   Publishing an `html` or a written version also opens its page once, as a file in the person's default
   browser, when a person is at the terminal: no run at all, or a run with no driver or a terminal
   one. Never under a cockpit or dispatch driver. The script reads that and does this, so no step
   here or in a caller opens it again (`references/turn-contract.md` § *Layout*). Opening is best effort: a
   failed open changes nothing and is not degradation, and the close still names the path. That
   page hands over to the shell at the version when scripts run, over a plain list of its screens.
7. **The pictures and the last look** — HTML versions only, prototypes included (a scene is
   pictured from its still page, never the working prototype); never for an ASCII or a written
   turn. Run
   `turn.mjs capture --plan --task-path=<task_path> --subdir=<output_subdir> --version=<vNNN>`. It
   copies the picture of each unchanged screen (neither changed nor restyled) from the version built on and lists in `take` each
   picture still to be taken, with its `width`, `window_height`, `address`, `served` and `file`.
   - With a browser tool, take each listed picture (the one real call of step 5 comes first): open the line's `address` alone in a window
     `width` wide and `window_height` high at pixel ratio 1, and write the whole page as a PNG to
     the line's `file`. Each line is taken at its own size: a phone screen's line is 390 wide, so
     one window size never serves a whole plan. A `shell_browser` that `begin` printed is a
     browser tool here as in step 5, whatever the session's tool list shows. The number of lines
     is no reason to leave any: every listed picture is taken. A tool that refuses `file://` addresses is given the local server's address
     followed by the line's `served` (`references/visual-companion.md`); a tool that reports where
     it saved a file has that file copied to the line's `file`.
   - Then run `turn.mjs capture --check` with the same flags, with `--no-browser-tool` only when
     `begin` printed a null `shell_browser` and the session has no browser tool of its own: with a
     shell browser tool on the machine the check refuses the switch, `capture-browser-tool-found`.
     When the one real call was refused by the session, run it with `--browser-refused` instead
     (never with both): the check gives each picture not there as `browser-refused` and its close
     says the browser tool was refused in this session, with no probe overruling it.
     Its `not_pictured` lines give each screen left without a picture and the
     reason, and its `removed` lines each file the check itself removed for failing: a picture
     gone after the check is in that list, and nothing else took it. A picture that is `missing` while a browser tool is there was not taken: take it and
     check once more, then go on with what the check says.
   - Then read the pictures just taken as the turn's last look: every one in a turn with a few,
     and in a turn with many at least one per distinct `base` among the changed screens.
   - Nothing is fixed here: a published version is never changed. A fault the look finds is said
     in the close, and the next turn fixes it.
8. **Stop the viewer** if step 5 started one, close the browser step 5 opened through the shell
   (`<plugin root>/skills/orchestrator-framework/references/browser-tools.md` § *What a step needs*, its *A step closes the browser it opened* rule), and return. The turn stops the
   local server only when the turn's own `start` answered `reused: false`: a server that answered
   `reused: true` is left running, since a person or another turn owns it. A turn that ends before
   this step, on a refusal or a failed step, does both first all the same. A server or a browser
   step 7 started is stopped or closed the same way.

**The pictures lines of the closing words.** After `finish`'s result, in every entry — a terminal
turn's closing message, and in node mode or an inline call the text handed back beside the result
— the close carries these lines in this order. They never go into `notes`, the turn result, the
node's values or `turn-result.json`:

1. "Pictures of `<version>`: `<taken>` taken, `<copied>` copied." and, when any, "Not pictured:
   `<slug>` (`<reason>`), `<slug>` (`<reason>`)." and, when the check removed a file, "The check
   removed `<path>` (`<reason>`): a picture that fails it is not kept."
2. With no browser tool: "No browser tool in this session: the pictures of `<n>` screens were not
   taken." For one screen: "No browser tool in this session: the picture of 1 screen was not
   taken." Or, when the one real call was refused and the check ran with `--browser-refused`:
   "The browser tool was refused in this session: the pictures of `<n>` screens were not taken."
   For one screen: "The browser tool was refused in this session: the picture of 1 screen was not
   taken." The version is published either way and is not marked as degraded.

   **Lines 1 and 2 are the `close` the check printed, copied word for word.** The close gives no
   other count and no other reason for a missing picture. On a refused call, the session's own
   sentence naming the refused command always follows the check's line. What else the session
   tried and saw, such as a browser tool that timed out, may follow as a sentence of its own,
   never in place of the check's reason.
3. "Last look at the pictures: `<n>` read, nothing to fix." or "Last look at the pictures:
   `<slug>`: `<what is wrong>`. A published version is never changed, so the next turn fixes it."
   followed by the next-turn command the close already ends with.

A refusal from the pictures step never fails the turn: the version is published, and the close
carries the refusal's message in place of line 1. `capture-browser-tool-found` is recovered first,
as step 7 says: the pictures are taken, and the check is run again without the switch.

### What a turn returns

The object `finish` prints, minus `ok`, `values`, `warnings` and `pictures`: `version`, `against`, `screens` and `changed`
(slug lists; for a written version `screens` is empty and `changed` holds the slugs of the sections that carry a mark), `restyled` when a carried screen took a new style, `notes`, `degraded` when there is any, `format`, `fidelity`, `gallery` (the version's
`index.html` relative to `task_path`, null for ASCII), `task_path` and `output_subdir`. A caller
puts these facts in its own summary.

**For an HTML version the turn also returns the pictures line: the `summary` that
`capture --check` printed**, the pictures as the check counted them and its reasons for any that
are missing. It is the caller's to read, not a person's: a caller's summary leaves the counts out, says in plain
words how many screens have no picture and the check's reason, and gives no other reason for a missing
picture; a turn handed back without the line has not ended. In node mode with `record` set, the `values` block goes to the
node unchanged for its completing write.

### Degradation

A turn that cannot do everything records why on the version and still finishes it; it never
waits. The codes are a closed set:

| Code | When | What the version holds |
|---|---|---|
| `no-node` | Node is unavailable, which happens only outside an engine run | `ascii-mockups.md`, or `scope.md` for a written turn, with a hand-written manifest and index entry |
| `render-touches-dom` | `frames.mjs` refused a DOM access | sketch pages from the same scenes; `prototype.html` kept; `fidelity: sketch` |
| `render-failed` | any other `frames.mjs` refusal | as above |
| `grounding-unavailable` | no usable pack, and building one was tried and failed | pages drawn from the codebase alone; a null grounding digest |
| `incomplete` | not every screen the note asked for could be drawn | the screens that were drawn |
| `reference-missing` | a screen changes an existing screen and was drawn without a current reference of it: the screen could not be found or harvested, or its page could not be added to a pack whose shared source changed since the seal | the screen as drawn, with `existing` and no `base`; the notes name it, and the notes panel of the shell says it is not from the current screen |

### The no-Node path

Reachable only from a terminal inline turn or an inline call: an engine run always has Node. The
turn writes by hand, in the shapes `references/turn-contract.md` § *The files a turn writes* spells: a written turn writes
`scope.md`, and any other format writes ASCII. A written turn never falls back to ASCII.

- the version is one above the highest number among the `versions/` folders and the
  `versions/index.json` entries; create its folder;
- dispatch the ASCII agent to `versions/vNNN/ascii-mockups.md`, as in step 4; for a written turn,
  write `versions/vNNN/scope.md` yourself, by the grammar;
- write `vNNN/manifest.json` and append the `index.json` entry, setting `latest`; every hand-written
  entry carries `format`: `ascii` for the ASCII fallback, `scope` for a written version, whose
  `changed` lists the sections holding a mark;
- copy `ascii-mockups.md` to the flat `<output_subdir>/ascii-mockups.md` and remove a flat
  `scope.md` a written latest version left; for a written version copy
  `scope.md` flat and remove the flat `.mockups.json` and `ascii-mockups.md`. No `index.html` is
  rendered: the local server opens such a version at its `scope.md`;
- add the degraded code `no-node` and the note "Node is unavailable: the version's bookkeeping was
  written by hand and no script checked it".

That path takes no pictures: it writes ASCII or a written scope. Its close gains: "Node is
unavailable, so the folder's shell was not refreshed and does not list `<version>`; run
`/maister:mockup-studio --shell --task=<folder>` where Node runs."


---

## Terminal entries

| Typed | What runs |
|---|---|
| `/maister:mockup-studio --turn "<note>"`, no target | Hands off to the workflow engine: invoke the `maister:workflow-engine` skill with the Skill tool, naming the workflow `builtin:mockup-studio`, with `note` and the flags below as its inputs (`--subdir` is `output_subdir`). The run gets its own task folder under `.maister/tasks/mockup-studio/`, and its node runs this skill in node mode. Relay the engine's start banner |
| `--turn "<note>" --task=<dir>`, `<dir>` a `mockup-studio` record folder (under `.maister/tasks/mockup-studio/`) | **A recorded turn N+1**: hands off to the workflow engine as the first row does, with `task_path` set to `<dir>`, `output_subdir` to `--subdir` or `analysis/mockups`, the new `note`, `against` set to `--against` when given, else to `latest` in `<dir>/<output_subdir>/versions/index.json` (left out when there is no index yet), and `fidelity` set to `--fidelity` when given, else to the `fidelity` the manifest of that version records (left out when there is no version yet), since a run started with none is given the definition's `sketch`. The run writes its own record folder, state values and `turn-result.json`, exactly as a driver's turn N+1 (*Turn N+1, and the record folder*) |
| `--turn "<note>" --task=<dir>`, `<dir>` any other workflow's task directory (development, product-design, quick-design's `design/`) | An inline turn on `<dir>/<--subdir, or analysis/mockups>/`, whether or not a version exists there (none means `v001`), with `fidelity` passed only when `--fidelity` is given. No run state, no dashboard, no `turn-result.json`, no INDEX rows: the turn belongs to that workflow's own record |
| `--turn "<note>"` from inside a task directory whose `<subdir>/versions/index.json` exists | The same as `--task=<that directory>`: a recorded turn N+1 for a `mockup-studio` record folder, an inline turn for any other |
| `/maister:mockup-studio "<text>"` | Read as `--turn "<text>"` |
| `/maister:mockup-studio --ground` | Makes sure the grounding pack has current references: it draws again only the pages whose sources changed, adds the ones that are missing, and leaves every fresh page as it was sealed; nothing to draw is its whole close. It redraws the whole pack only with `--all`, or when the tokens or the shell changed, the frame drawn again differs from the sealed one and the person chose every page, and names the pages and agents before it starts. Flags: `--screens=<names>`, these references only; `--all`, everything, or with `--screens` those pages even when fresh; `--yes`, never ask, and draw only the pages whose own files changed: when the tokens or the shell changed, the other pages are marked stale and the close counts them. Follow `references/grounding-pack.md` § *The ground entry*, which holds the one question. Before it plans, it checks the stale pages: `turn.mjs ground-diff` writes the change of each one's sources, fresh agents answer whether that change could show on the page — dispatch the `maister:grounding-change-checker` agent with the Task tool, one per group `ground-diff` prints and at most four at once, with the model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:grounding-change-checker --host=claude` prints, in the foreground — and `turn.mjs ground-reseal` takes the pages whose change does not show as current again, with no redraw; `--all` skips the check, and a session that cannot dispatch an agent skips it too. The drawing runs in fresh agents, at most four at once: dispatch the `maister:grounding-pack-builder` agent with the Task tool, with the model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:grounding-pack-builder --host=claude` prints, in the foreground as step 4 dispatches a drawer, and a prompt that carries only the inputs that agent names — nothing this session saw of the old pack. This session neither reads nor writes the pack's files itself, and touches no task folder. A workflow step or a driver that runs it passes `--yes`, takes the close as its result and handles the commit itself |
| `/maister:mockup-studio --capture` | Runs the pictures step (step 7) for one published HTML version, with flags `--task=<dir>`, `--subdir=<rel>`, `--version=<vNNN>` (default: the latest), `--screens=<slug>,<slug>` and `--retake` (with `--screens`, to take the named pictures again whether or not their files are there): the plan call, each picture taken with the session's browser tool, the check call, then the pictures lines of the closing words as its close. It changes no page and no manifest |
| `/maister:mockup-studio --shell` | Runs the `shell` verb, `turn.mjs shell --task-path=<dir> --subdir=<rel>`, on a folder a turn has published into, with flags `--task=<dir>` and `--subdir=<rel>`: it writes the folder's `viewer-data.js` and `index.html` and no other file, which gives a folder of older versions its shell. The close is "Wrote the shell for `<folder>`: open `<folder>/<subdir>/index.html`." |
| `/maister:mockup-studio --view` | Starts the local server for the folder, or reuses the one running for it (`references/visual-companion.md`), with flags `--task=<dir>`, `--subdir=<rel>` and `--stop`, and closes with its address; with `--stop`, ends it. The close is "The mockups of `<folder>` are served at `<url>`. The server ends by itself when idle; stop it with `/maister:mockup-studio --view --stop --task=<folder>`." When the folder holds no `index.html` it adds "This folder has no shell yet, so the address opens its latest version; run `/maister:mockup-studio --shell --task=<folder>` to add it." The close of `--view --stop` is "Stopped the local server for `<folder>`." or "No local server was running for `<folder>`." `--view` writes nothing but the server's own pid file |

The flags of `--turn` are `--format` (`html`, `ascii` or `scope`), `--fidelity`, `--scope`, `--against`, `--context` (a folder of source material, the `context` input), `--subdir` and `--task`. Any other
flag is named as not taken, in one line, and the turn runs without it. Each other entry takes the flags in its row and names any other flag as not taken. A call with no note and no `--ground`, `--capture`, `--shell` or `--view` draws nothing: say a note is needed and show the command.

`--task` may be left out of `--capture`, `--shell` and `--view` inside a task directory whose `<subdir>/versions/index.json` exists, as for `--turn`; otherwise the entry says a folder is needed and shows the command. `--turn` (or bare text), `--ground`, `--capture`, `--shell` and `--view` are one entry each: a call that carries two says so in one line and runs nothing. A refusal from the local server (`root-missing`, `ports-busy`, `folder-unwritable`) or from a verb is the close, in the refusal's own words.

**The closing message** of a terminal turn opens with the version and what it holds: how many
screens, and which changed, by their titles (the changed sections, for a written scope), and which were restyled. Then come
the notes, and only then the page to open, by its path from the project root:
`versions/vNNN/index.html` under the folder (for ASCII, `ascii-mockups.md`; for a written scope made
without Node, `scope.md`). The folder is never what the message opens with: the workflow engine's
`references/node-summaries.md` § *In the words of the reader* holds the rule. It ends with the exact next
command, `/maister:mockup-studio --turn "<note>" --task=<folder>`, with `<folder>` the task folder
relative to the project root and `--subdir=<output_subdir>` added when it is not
`analysis/mockups` — because a bare second `--turn` from the project root starts a new run at
`v001`. When `<folder>` is a `mockup-studio` record folder, that command records the next turn
as a run of its own. A workflow run ends the same way, from its node's prose.

A close names the grounding pack as uncommitted only when `git status --porcelain -- <grounding>`,
run from the project root in this turn, lists a path under it. An earlier turn's note to commit the
pack is never repeated without that check: the person may have committed it since.

### Folder rules

- A first terminal turn's folder is the engine's `.maister/tasks/mockup-studio/<YYYY-MM-DD-slug>/`,
  the slug from the note.
- The legacy `.maister/tasks/mockups/` is a folder run readers skip. Nothing new is written there.
- The skill writes nothing outside the target folder, the INDEX file (`emit_index_rows`), the
  grounding pack (when a turn builds it or adds a reference to it, or `--ground`) and, in node mode with `record` set,
  `turn-result.json` in the run folder. A browser tool's snapshots, logs and look-only
  screenshots from the look pass go to the scratch directory `scratch-dir` makes, which git
  ignores, never elsewhere in the project.

### Turn N+1, and the record folder

- A `mockup-studio` run's record folder is `.maister/tasks/mockup-studio/<YYYY-MM-DD-slug>/`. It
  always holds `orchestrator-state.yml` and `turn-result.json`.
- With `task_path` given, the turn writes under `<task_path>/<output_subdir>/` only, which is not
  the record folder. With `task_path` absent, the target is `<record folder>/<output_subdir>/`.
- **Turn N+1** is a fresh `mockup-studio` run with the same `task_path` and `output_subdir`, the new
  `note`, and `against` set to the last version that is not a clickable one, which is `latest` in
  `versions/index.json`; after a clickable turn the previous run's `values.version` is the
  clickable version, so it is not the one to pass. Its `fidelity` is the one the new turn
  names, else the one that `against`'s `manifest.json` records, which after a clickable turn is not
  the previous run's `values.fidelity`: the definition's `sketch` is a first turn's default, and a
  next turn started with none would otherwise draw a sketch over a prototype. There is no reopen
  verb.
- **One record folder per turn.** Turn N+1's run gets a record folder of its own, holding its
  `orchestrator-state.yml` and `turn-result.json` and no versions; its `task_path` names the
  folder the versions live in — turn 1's record folder, when turn 1 had no `task_path`. Its
  closing command names that same folder, so every later turn stays on one version list.
- One folder therefore holds one version list however many runs wrote it, and each run's
  `values.version` and `values.against` bind that run to its version without reading the index.
  A reader lists every turn on a folder from the record folders under
  `.maister/tasks/mockup-studio/`: those whose recorded `task_path` input is that folder, plus the
  folder itself when it is a record folder with no `task_path`, ordered by `values.version`.

---

## Running the scripts

The scripts are `<plugin root>/skills/mockup-studio/scripts/turn.mjs` (`begin`, `finish`,
`ground-status`, `ground-clear`, `ground-frame`, `ground-seal`, `ground-add`, `capture`, `shell`), `<plugin root>/skills/mockup-studio/scripts/frames.mjs` (`export`)
and `<plugin root>/skills/mockup-studio/server/index.mjs` (`start`, `stop`). The plugin root is
this plugin's own directory — the one holding `.codex-plugin/plugin.json` or
`.claude-plugin/plugin.json`, two levels above the base directory the loader shows for this skill. Run each script by that absolute path, never
through an environment variable a host may leave unset; a path holding a space goes in single
quotes.

Each prints one JSON object. Exit 0 is success; exit 1 is a refusal, `{ok: false, code, message}`,
whose message says what happened, what landed and what to do; exit 2 is a usage error. The scripts
return codes only: every sentence a person reads in the notes is written by this skill.

---

## Local references

Print a section of these with `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at='skills/mockup-studio/references/<file> § <section>'` from the project root, one `--at` per section, several in one call; never open them with the read tool, since they sit outside the project and a host may stop the run to ask before that read. Only the no-Node path, which has no such command, reads them by path.

| File | When to print | The sections | Purpose |
|---|---|---|---|
| `drawing.md` | Step 4, an HTML sketch | *What style.css holds*, *The order of writing* | The version stylesheet and the files of an HTML sketch, and the order they are written in |
| `turn-contract.md` | Steps 3–4; the no-Node path; a refusal | *The input file*, *The written scope*; *Layout*, *The files a turn writes*; *Refusals* § the code | The folder layout, `.turn.json`, the written scope's grammar and check, every file's keys, one refusal table with recoveries |
| `grounding-pack.md` | Step 2; `--ground` | *The per-turn read*; on `missing`, *What the pack holds*, *What to harvest*, *Building afresh* and *Sealing*; for `--ground`, *The ground entry* and *Refreshing the pack*; for an existing screen with no reference, *What to harvest* and *Adding one reference* | What the pack holds, how it is built and sealed, how one reference is added, the per-turn read |
| `prototype-page.md` | Step 4, prototype fidelity | *What the page is*, *The two scripts*, *How the stills are made* | The prototype page contract and how its scenes become screens |
| `visual-companion.md` | Step 5 or 7, when `file://` is not available; `--view` | *Starting and stopping*; *A viewer left behind* on a refusal | The read-only local server: who starts it, start, stop, reuse |
