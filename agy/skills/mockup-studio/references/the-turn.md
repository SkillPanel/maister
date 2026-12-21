This file is part of `<plugin root>/skills/mockup-studio/SKILL.md`, moved whole by the build; a relative path in it such as `references/<x>.md` is relative to `<plugin root>/skills/mockup-studio/`.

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
   - `stale`, with `existing.stale` true: the pack is stale for a screen this turn changes, so it
     is refreshed for those screens before anything is drawn, as `references/grounding-pack.md`
     § *Refreshing the pack* says, with the same `--existing`, `--narrow` and no question: only
     the stale pages of those screens are drawn again, after the frame and its `ground-frame`
     check when a frame source changed. A turn never draws every page for a frame change: a page
     it does not draw stays marked stale for a later `--ground`. A plan that is `full` for another
     reason (an older schema, an unfinished build) is said in one line before it starts:
     "Redrawing the whole grounding pack (<why>): <pages> reference pages with <agents> drawing
     agents." Then run `ground-status` again and use the pack it reports. The note is "Refreshed
     the grounding pack at `<path>` for <the screens> (<the changed sources>); commit it so later
     turns and machines reuse it." A session that cannot dispatch an agent never refreshes in its
     own place: it takes the next row, and draws each existing screen a changed source backs as
     `reference-missing` (step 4).
   - `stale` in any other way: use it as it is, record it stale, and add the note "The grounding
     pack is stale (<reasons>); run /maister:mockup-studio --ground to refresh it." Only the case
     above draws a recorded page again.
   - `fresh` (also with `schema-newer` alone): use it.
   - Building or refreshing was tried and failed, or `grounding-malformed`: draw from the codebase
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
   refusal means the pack is stale for the screen after all: refresh as above, once. A screen
   that cannot be found in the project, cannot be harvested, or whose page the pack still refuses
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
     dispatch one `maister:mockup-screen-drawer` agent per group through `invoke_subagent`, with the
     model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:mockup-screen-drawer --host=agy`
     prints just before (inside a workflow run add `--state=<run's orchestrator-state.yml>
     --node=<the node under way>`), several calls in one message.
     A dispatch returns at once and its result arrives as a later message: wait for every group's
     result message, and then run `finish`. The turn goes on until `finish`.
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
   - **ascii:** dispatch the `maister:ascii-mockup-generator` agent through `invoke_subagent`, with the
     model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:ascii-mockup-generator --host=agy`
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
   `--record=<record>` when `record` is set and `--pack=<project root>/<grounding>` when the turn
   uses a pack. It publishes the version, refreshes the flat view, writes the shell and its data,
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
| `reference-missing` | a screen changes an existing screen and was drawn without a current reference of it: the screen could not be found or harvested, or the pack was stale for it and could not be rebuilt | the screen as drawn, with `existing` and no `base`; the notes name it, and the notes panel of the shell says it is not from the current screen |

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
