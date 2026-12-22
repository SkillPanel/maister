# Grounding pack

A mockup looks like the product only when it is drawn from the product's own values: its colours,
fonts, radii and shadows, its app shell, its real copy. Rediscovering those every turn is slow and
drifts from turn to turn, so they are harvested once into a **grounding pack** that every turn reads,
and that records what it was built from so a turn can tell when it has gone stale.

**Make sure the pack has current references for the screens you change.** For a screen it has no page
for, add one (`ground-add`, *Adding one reference*); for pages whose sources changed, refresh it
(`--ground`, *Refreshing the pack*). Both leave every fresh page alone. The whole pack is drawn again
only when its tokens or its shell really changed and a person chose every page — the frame is drawn
again first and compared with the sealed one — when its schema is older than the plugin's, or when a
person asks for it with `--all`.

A turn builds the pack when `ground-status` says `missing`, and adds the page of a screen it has none
for. It never refreshes an existing pack: a stale pack is used as it is, and the turn's notes name the
stale pages it drew on. A page reads stale whenever a source's bytes change, and most changes never
reach what the page shows, so a refresh drawn at every turn would cost far more than it gains. Only
`--ground` refreshes, and it first asks of each stale page whether its change shows on it at all
(*The ground entry*). A development run never refreshes the pack for its own change either: its close
names in one line the pages that change left out of date.

---

## What the pack holds

At the `grounding` directory, `.maister/docs/design-context/` by default, in the project the session
runs in — in a multi-repository workspace, in each member repository, never in the workspace root.

| Path | Holds | Binding |
|---|---|---|
| `tokens.md` | the resolved values: hex colours with their token names, font families and sizes, spacing and radii, shadows, and component recipes (what a primary button, a card, an input look like, by the class or component name the code uses); and, under a `## Responsive` heading, how the product lays out by width | yes — a turn uses these values and names, never invented ones |
| `shell.html` | the app shell as one still page: header, navigation, sidebar and content frame, with a marked slot for the screen | yes — every screen is drawn inside it |
| `strings/` | i18n strings, copied or excerpted per locale or feature | realistic copy, not lorem ipsum |
| `reference/` | still HTML pages of existing screens, one `<slug>.html` per screen, each recorded with the source files that produce that screen | yes, for a screen that changes that screen: it starts from the page. Guidance on density and layout for every other screen |
| `grounding.json` | what the pack was built from, which sources back which reference page, and its digest | written by `ground-seal` and `ground-add` only |

**Images stay where they are.** Screenshots, logos and icons are recorded in `grounding.json` by
path and hash, never copied into the pack. The folder is committed with the project, and docs
checks skip it: it is the studio's, outside the documentation index.

---

## What to harvest

**Resolved values, not pointers.** The pack is read by a turn that will not chase imports, so write
the value a token resolves to beside its name: `--color-primary: #2563eb`, not "see theme.ts". A
value the code computes at run time is written as it resolves for the default theme, and the
dark theme beside it when the project has one.

**Theme sources** — the files the values come from:

- the Tailwind config (`tailwind.config.*`) and other utility configs (`panda.config.*`,
  `uno.config.*`);
- CSS custom-property files — the stylesheets that declare `--name: value` at the root;
- theme modules: `theme.{ts,js,json}`, token files (`tokens*.{json,js,ts,css}`, `design-tokens*`),
  a component library's theme object;
- the theme or component package in the lockfile (a `@chakra-ui`, `@mui`, `@mantine` or shadcn
  setup) — recorded as a lockfile source naming the package.

**Shell sources** — only the files that draw the frame around every screen: the header, the
navigation, the sidebar, the content area. A change to one draws the frame again, so a router, a
route table or an entry file that only picks or mounts a screen is not one: it gets no kind and is
left out of `sources` and of every page's own, since a new route changes no screen that is there. A
file that does both is a shell source. Where to look, by stack:

| Stack | Shell sources |
|---|---|
| React / Next | `app/layout.*`, `pages/_app.*`, `components/{layout,shell,nav*,header,sidebar}*` |
| Vue / Nuxt | `layouts/*.vue`, `App.vue` |
| Svelte(Kit) | `+layout.svelte` |
| Angular | `app.component.*`, `*layout*` |
| Rails / Django / Laravel | `layouts/application.*`, `base.html`, `layouts/app.blade.php` |
| Plain HTML | `index.html` |

Read the shell sources and draw `shell.html` as the shell renders: real navigation labels, real
component structure, the tokens applied. When nothing matches, record no shell source, write a
minimal `shell.html` — a header and a content frame in the project's tokens — and say in
`tokens.md` that the shell is heuristic, so a later `--ground --all` in a project that grew a layout
replaces it.

**Frame sources are the frame alone.** The theme, tokens and lockfile sources are the stylesheets
and config that define colours, type, spacing, radii and shadows — the token css, a Tailwind or
theme config, a theme module — and the lockfile's theme package. The shell sources are the app's own
frame layout files: the shell, its top bar, the global navigation. **A component the pages use is
never a frame source**, however many pages use it — a chip, a list box, a menu, a width hook, the
toasts: it is a source of each page that uses it, listed in that page's own `sources`. A frame
source that changed costs a frame check (*Refreshing the pack*); a component that changed costs the
pages that list it. The engine does not judge a file's role, so a component a pack recorded as a
frame source costs one frame agent and a comparison, never a full rebuild by itself, and the next
frame drawn records its sources under this rule.

**The frame's facts** — what the frame holds, recorded beside its sources as `frame`, two lists and
never maps: `values`, every token name the theme and token sources declare with the value it
resolves to (the default theme; a dark value as `<name>@dark`), one `{name, value}` each, and
`shell`, the shell's regions and global navigation labels in the order the screen shows them, one
string each: `region: <its name in the code>` or `nav: <the label as the product shows it>`, with
no description. A keyframe or an animation rule is not a token and is in neither. They are the
frame's content, not its wording: a frame
drawn again from sources whose values did not change records the same facts, however `tokens.md`
is written, and the seal keeps a hash of each list to compare with.

**Responsive layout** — written in `tokens.md` under a `## Responsive` heading, from the theme and
shell sources: the breakpoints by name and width, and what the shell does under the narrowest one
(the sidebar becomes a drawer behind a menu button, the navigation moves to a bottom bar). A
product with one fixed layout says so there in a line. This record is what tells a turn to draw
phone versions, and how the shell looks in one.

**Strings** — the i18n catalogue (`locales/`, `i18n/`, `messages/`, `*.po`, `en.json`): the
navigation labels and the strings of the features most mockups touch.

**Reference pages** — existing screens, each drawn as one still HTML page, `reference/<slug>.html`,
with the pack's tokens inside the pack's shell. A page is a picture of the product, not code from
it, and it is drawn from the source files that produce the screen, read now: its component tree,
every section in the order the screen shows them, the copy from the strings, and the states those
files render — a fold open or closed as it starts, an error, an empty list. Nothing is left out to
keep the page short: a section missing here is missing from every mockup that starts from it. A
build draws two or three screens worth matching and every screen it is asked to cover, and records
each page with the files it shows (*Sealing*).

**A page's sources are the files whose markup, copy or style it shows**: the screen's own file, the
components it uses, a module that holds its labels. A module that only computes, stores or fetches
values — a data store, an API client, a validation or export helper — is read when the page needs it
and left out of the page's `sources`: a change to it changes nothing the page pictures, and listed
it would put the page out of date after every change to logic. A file that does both is a source.

**Start from what a run already found.** When the task folder holds an
`analysis/codebase-analysis.md`, take its design-system findings first and search only for the
gaps.

---

## Building afresh

A full build, a first one included, starts from an empty pack and writes every file new.

1. **Clear.** `turn.mjs ground-clear --pack=<pack>` deletes everything in the folder but
   `grounding.json` — `tokens.md`, `shell.html`, `strings/`, `reference/`, a stale `.sources.json` —
   and records the build's start in the marker `<pack>/.build-started`. It creates a missing folder,
   so a first build runs it too, and keeps the pack's `.gitignore`, which it makes sure lists the
   marker, `.sources.json` and `.sources/`: a build that fails or is abandoned leaves them, and none
   is ever committed.
2. **Harvest and write.** Harvest each value again from the sources, the recorded ones and whatever
   *What to harvest* finds now, and write each file from what was harvested. Never read the old
   pack, by any route — a backup copy, its git history, an earlier mockup — to diff or patch it: a
   patch carries only the differences someone noticed, and the seal would then certify the rest as
   fresh.
3. **Seal**, below. `ground-seal` refuses a pack sealed before that was not cleared for this build
   (`pack-not-cleared`) — a pack fresh from a clone or a checkout included, since checkout times
   prove nothing — and one that holds a file older than the clear (`pack-not-rebuilt`). On success
   it removes the marker, which is therefore never committed; the marker is a dot-file, so it is
   in no digest and `ground-status` never reads it.

**A page is drawn again in a fresh agent.** A session that has already read the pack — a mockup turn
reads it on every call — cannot un-read it, and a page it drew again would be written partly from
memory: values carried over unchecked, content dropped that memory did not hold. So a full rebuild
and a refresh hand the drawing to `grounding-pack-builder` agents (*Refreshing the pack*). A turn's
build of a `missing` pack stays in the turn: there is no old pack to remember. A session that cannot
dispatch an agent does not draw a recorded page again in its own place, where the old one may already
have been read.

**Putting the old pack back.** A caller that needs the old pack on failure copies the whole folder
before the build, and restores by replacing the folder with that copy — the folder removed, the
copy put in its place — so no file the build wrote, the marker included, stays behind.

---

## Refreshing the pack

**Only `--ground` refreshes.** A mockup turn never draws a recorded page again: it draws on a stale
page as it is and names it in its notes (*Staleness*). `--ground` checks the stale pages first
(*The ground entry*), takes the ones whose change does not show as current again, and redraws the
rest by the plan below.

**The plan is data.** `ground-status` prints `plan`, what would be drawn and why, and writes nothing:
`kind` (`none`, `refresh` or `full`), `redraw` (each page with the changed sources behind it), `add`
(each named screen with no page), `strings`, `kept` (how many pages stay as sealed), `groups` (the
pages of each drawing agent), `agents` (how many are sent in all) and, for a full rebuild, its reasons
in `why`. When a frame source changed and nothing else makes the rebuild full, the plan is a
refresh with `frame_check`: the frame is drawn first and compared, and `if_frame_differs` names the
pages and agents a full rebuild would take if it differs — the count is known before anything is
drawn. `--existing=<names>` scopes it to those screens; a stale page that shares a changed source
with one of them comes along, since that source is hashed again, unless the plan is narrow: a narrow
plan draws those screens alone and marks the pages it leaves (*Left behind by a narrow build*).
`--all` plans a full rebuild, or
with names those pages whether stale or not. A fresh page is never in a plan without `--all`, unless
the whole pack is drawn again. A name in `add` that a recorded page pictures under another name is
given by that page's slug instead, and the plan taken again.

**Who draws what.** The script groups the pages: one drawing agent for up to three pages, another for
every three more, never more than four at once, the pages with the most sources spread first.

1. **Clear.** `turn.mjs ground-clear --plan --pack=<pack> --root=<project root>`, with the same
   `--existing` and `--all` the plan was taken with, and `--narrow` for a plan that must not widen
   (`--ground --yes`, or the person's choice of only the stale pages). It works the plan out again, clears only what it
   draws, keeps it in the build marker and prints it. On `none` there is nothing more to do.
2. **Draw.** Dispatch `grounding-pack-builder` agents, as the skill's `--ground` row says. When the
   plan's `frame` is true, one `frame` agent goes first and is waited for, since every page is drawn
   from its tokens and shell; with no `groups` it also chooses the pages of a first build.
   **The frame first.** When the plan's `frame_check` is true, the frame agent is given `check`: it
   draws `tokens.md` and `shell.html` and records the frame's sources and facts, nothing else. Once it
   returns, run `turn.mjs ground-frame --pack=<pack> --root=<project root>` and go on with the plan
   it prints. It refuses a frame file that is missing or not in its shape and decides nothing: the
   message gives the shape, so put the same facts in it and run the verb again. It compares only the
   part whose sources changed, the token values or the shell, and names it in `compared`. A pack
   sealed before each part had a hash of its own may hold nothing to compare with: `compared` is
   then empty, the answer is `same`, no page is redrawn for it, and the seal records both hashes.
   `same`: the refresh goes on as planned. `changed`, a plan that is not `narrow`: the
   plan is now a full rebuild — every page and the strings cleared, the frame just drawn kept — and
   before its agents are sent the caller says so in one line: "The tokens or shell changed
   (<the changed frame sources>): redrawing all <pages> reference pages with <agents> drawing
   agents." `changed`, a `narrow` plan: it goes on as planned, and the seal marks every page it
   keeps as drawn under the old frame (`frame_stale`), stale until a later `--ground` draws it.
   Then one `pages` agent for each entry of `groups`, all in one message. Each writes its own input file,
   `<pack>/.sources/<group id>.json`. A group that failed gets one fresh dispatch.
   **The strings follow a redrawn page.** A page is often drawn again because its copy changed, and a
   later turn takes its copy from `strings/`. So the agent that redraws a page also updates that page's
   entries there, and no others, when what it drew says something else. An agent given the whole
   strings to draw again writes them from the catalogue instead.
3. **Seal** once every agent has returned: `turn.mjs ground-seal --pack=<pack> --root=<project root>`.
   After a refresh it refuses a planned page nobody drew or dropped (`pack-not-rebuilt`) and a page the
   plan does not draw (`sources-file-malformed`), takes again only the hashes of the pages drawn, and
   keeps the rest as sealed. After a frame check it records the frame's sources as the frame agent
   listed them: one the pack recorded as a frame source and the agent no longer lists stays, as a
   `screen` source with its sealed hash, while a page lists it. A source other pages share that changed after the clear is refused too,
   unless the build is narrow: clear with `--plan` again. It prints `build`, which `grounding.json` keeps as `last_build`: what was
   drawn again, why and from which changed files, what was added and dropped, and how many pages were kept.

A refresh that stops before its seal leaves the pages it cleared missing; running it again finishes it.

### The ground entry

1. **Check the stale pages first.** A stale page whose change does not show on it is taken as current
   again, with no redraw. Run `turn.mjs ground-diff --pack=<pack> --root=<project root>`, with
   `--existing` from `--screens`. It writes the git diff of each checkable page's changed sources,
   from the blob the pack sealed to the file as it is now, and prints the pages, the `groups` and
   how many `agents` to send. With no `pages` there is nothing to check: go on to the plan. Otherwise
   dispatch one `grounding-change-checker` agent per group, at most four at once, as the skill's
   `--ground` row says; each writes `<pack>/.checks/<group id>.json`. Then run
   `turn.mjs ground-reseal --pack=<pack> --root=<project root>`: each page answered not visible has
   its sources hashed again and reads fresh, and a page with no answer counts as visible. A
   `diff-outdated` refusal means a source changed after the diff: run `ground-diff` again. A page
   `ground-diff` leaves `unchecked` (its frame changed, a source is gone or belongs to the frame, the
   change is binary or too large, or git no longer holds the sealed content) is redrawn as before.
   `--all` skips this step and `--yes` runs it. A `pack-unsealed` refusal (no sealed pack, or a build
   under way) skips it, since the plan draws that pack in full or finishes it; so does a session
   that cannot dispatch an agent, which redraws as before.
2. Take the plan: `ground-status` with `--existing` from `--screens`, and `--all` when given.
   `none`: close with "The grounding pack is current: <kept> references, nothing redrawn.", after the
   re-seal line and before the commit note when the check re-sealed pages (step 5).
   With `--yes`, go straight to the clear, with `--narrow` beside the same flags, and follow the plan
   it prints: every page whose own files changed (or, with names, those screens), the changed
   strings, and no more. On its `none`, close the same way when `ground-status` shows no page stale, and otherwise with "Nothing to
   redraw: <n> pages stay marked stale from an earlier change to the tokens or shell.", `<n>` the
   `references` whose `stale` is true. `--all`, or a pack that cannot be used as it is (missing,
   unreadable, unfinished, an older schema), is still drawn in full.
3. **Ask once, before a full rebuild only.** When the plan's `asks` is true and the call carries no
   `--yes`, run `turn.mjs ground-ask` with the same flags and ask what it prints with the `question` tool,
   its arguments passed exactly as printed. "Redraw everything" goes on; "Only what changed" drops
   `--all` and goes on with that plan; "Leave the pack as it is" closes, with nothing written. A
   frame check counts as a full rebuild here, since it may turn into one: "Every page if the frame
   differs" goes on with the plan; "Only the stale pages" goes on with `--narrow` added to the clear.
   Only "Every page if the frame differs", or `--all`, lets a changed frame redraw every page. A
   refresh never asks, nor does a first build. **Every asking is a fresh `ground-ask`**, a second one
   in the same session too: its reasons and counts are those of the pack as it is now, so never
   repeat the question from an earlier print or from memory. `grounding-malformed` from `ground-status` is a full
   rebuild: go on from here.
4. Clear, draw and seal, as above.
5. Close from the seal's `build`, each redrawn page's changed files its `sources`: "Refreshed the grounding pack (digest `<first 8>`): redrew <pages>
   (<the changed sources>), added <pages>; <kept> kept as they were." or "Rebuilt the grounding pack
   (digest `<first 8>`): <why>.", then the commit note. When the check re-sealed pages, the close adds
   "Re-sealed <pages>: their changes do not show on them." After a frame check the close adds one line:
   - `frame` `same`: "The tokens and shell were drawn again and match the sealed ones."
   - `frame` `same` with `frame_compared` empty: "The tokens and shell were drawn again. The pack held
     no separate record to compare them with, so no page was redrawn for them; if their look really
     changed, run /maister:mockup-studio --ground --all."
   - `frame` `changed` in a narrow build: "The tokens or shell changed: <n> pages not drawn again are
     marked stale. A later /maister:mockup-studio --ground checks them;
     /maister:mockup-studio --ground --all redraws everything.", `<n>` the pages in `left_stale`.

   After any other build whose seal prints pages in `stale`, it adds "<n> other pages are still out
   of date." On a failure, the close names it and says the pack may be partly drawn: run `--ground`
   again, or restore it from version control.

**The question is this entry's alone.** A person typed the command, so a person answers. A turn, under
any entry, asks nothing and refreshes nothing. A workflow step or a driver that runs
`--ground` has nobody to ask and passes `--yes`: the plan is then narrow, recorded in `last_build`,
and never asked.

---

## Sealing

The digest and the source hashes are computed by code, never by the model. The steps below are those
of a build one session writes whole; drawing agents write `.sources/<group id>.json` instead, in the
same shape with every key optional, and `dropped`, the slugs of the pages they were given whose
screen the project no longer has.

1. Clear the pack with `ground-clear`, then write its files afresh (*Building afresh*).
2. Write `<pack>/.sources.json` with the file tool: `{sources, images, references}`. Each source is
   `{path, kind, package?}`, `kind` one of `theme`, `tokens`, `lockfile`, `shell` or `i18n`, the path
   relative to the project root; a `package-lock.json` source names its `package`. `frame` holds
   the frame's facts (*What to harvest*), in exactly this shape:
   `{"values": [{"name": "--accent", "value": "#336"}], "shell": ["region: header", "nav: Home"]}`.
   Without them the seal keeps no frame hash, and the next frame check has nothing to compare with. Each image is
   `{path}`. Each reference is `{slug, title, sources}`: the page `reference/<slug>.html`, the name
   the product shows for the screen, and the paths of the files whose markup, copy or style it shows
   (*What to harvest*), never a module of logic alone. A reference's
   source that `sources` does not list is recorded with the kind `screen`, so those files need no
   entry of their own.
3. Run `turn.mjs ground-seal --pack=<pack> --root=<project root>`. It hashes every source and image,
   computes the digest over them and the pack's own files, writes `grounding.json` and deletes
   `.sources.json` and the build marker. It prints the digest, the counts and
   `build`. A refusal keeps the input file; its
   recovery is in `turn-contract.md` § *Refusals*.

**Strings in `last_build`.** `strings` is true when the build drew the strings again or updated them
with a redrawn page: a file under `strings/` was written since the clear. An update with a page takes
no i18n source's hash again, so a changed catalogue still reads stale.

**A re-seal.** `ground-reseal` takes again the hashes of the pages the check answered not visible,
and nothing else: no page is drawn and the frame is untouched. A source of such a page that another
page lists goes into that page's `stale_sources`, so the other page stays stale until it is drawn.
It writes `last_build` with the kind `reseal` and the pages in `resealed`, each with its sources; the
next seal in the same pack carries them into its own `last_build.resealed`, so one record names what
the run took again with no redraw beside what it drew.

A hash is the file's git blob hash, so it matches what git records. A text file (one with no NUL
byte) is hashed with its CRLF line endings read as LF, as git stores text, so a checkout that
converts line endings — Git for Windows does by default — leaves a pack sealed elsewhere fresh; a
binary file is hashed as it is. A `package-lock.json` source
hashes `<package>@<version>` instead of the whole file, so a lockfile change for other packages does
not stale the pack. The pack's own files are in the digest too: a hand edit to `tokens.md` changes
it.

---

## Staleness

`turn.mjs ground-status --pack=<pack> --root=<project root>` reads `grounding.json` and writes
nothing. It prints a `status` — `fresh`, `stale` or `missing` — with its reasons and the paths that
changed or went.

A pack is **stale** when a source's blob hash differs or the source is gone, when the version
recorded for a `package-lock.json` package differs, or when its schema version is below the
plugin's. A schema version above the plugin's reports `schema-newer` and stays fresh: the pack is
used and never rebuilt by a turn. There is no time-based expiry, and images never make a pack stale;
only a full rebuild replaces them.

**Stale for which screens.** The pack records which sources back which screen: a reference's own
sources back the screen it pictures, and the `shell`, `theme`, `tokens` and `lockfile` sources back
every screen, as its frame and its look. `ground-status` prints `references`, each recorded one
with whether a source of its own changed or went. With `--existing=<names>`, the existing screens a
turn changes, comma-separated, it also prints `existing`: the `matched` names, each with its
reference, the `unmatched` ones, and `stale` with the `sources` responsible — the changed or gone
sources that back a matched screen. A name matches a reference by its slug, by its title or as one
of its source paths. A changed string catalogue alone, or a source only other screens' references
list, is stale for none of them.

**Left behind by a narrow build.** A narrow build draws only its own pages, and the pack says which
others are now behind. A page it kept while the frame changed carries `frame_stale` in
`grounding.json` (the reason `frame-stale`), and is redrawn with the reason `frame`, no source of its
own behind it. A page it kept while a source of that page was hashed again for another one carries
that source in `stale_sources` (the reason `page-stale`), and is redrawn with the reason `stale`.
Either way `ground-status` prints the page as stale, a person's later `--ground` draws it again, and
drawing it drops the mark. `--ground --yes` draws a page with
`stale_sources` again and leaves one that is only `frame_stale`, so calls nobody answers for never add
up to a redraw of every page.

**A stale page at a turn.** A turn draws on a stale page as it was sealed, records the pack stale,
and names the page in its notes and in the screen's notes in the gallery (`base_stale`). Only
`--ground` decides whether the page is out of date: it checks the diff of its sources before it
draws anything, and a page whose sealed content git no longer holds cannot be checked and is drawn
again.

**What a run changed** is a separate question. With `--state=<run's orchestrator-state.yml>`,
`ground-status` also prints `base`, the run's current base commit (`task.base_commit`: the commit the run started from, moved by `move-base` after a merge; null when
the run recorded none), and `touched`: the recorded sources whose content at that commit differs
from the working tree now, or that exist on one side only, by the same hashing rules. A pack stale
before the run and left alone by it is not touched; with no pack or no base, `touched` is empty. A
base git cannot read is refused as `base-unknown`.

---

## Adding one reference

A sealed pack takes one more reference page with nothing else drawn: the page of an existing screen
it has none for.

1. Find the files that produce the screen and draw `reference/<slug>.html` from them, as *What to
   harvest* says of a reference page, with the pack's tokens inside its shell.
2. Write `<pack>/.reference.json` with the file tool: `{slug, title, sources}`, as a reference in
   *Sealing*.
3. Run `turn.mjs ground-add --pack=<pack> --root=<project root>`. It hashes the page's sources,
   records the reference, takes the digest again over the pack as it now is and deletes the input.
   It prints the new digest, which is the pack's from then on.

What was sealed stays as it was sealed. No recorded hash is taken again, so adding never makes a
stale pack read fresh. A reference the pack already has is never replaced this way, and a source
the pack records with other content is refused (`source-changed`): the pack is then stale for this
screen, which is `--ground`'s work, not an addition's. A turn draws that screen without a page, from
its source files, and leaves the page to a later turn. The session that adds may have read the pack:
there is no old page of this screen to remember. A full rebuild keeps what was added, since
every recorded reference is drawn again. The refusals and their recoveries are in `turn-contract.md`
§ *Refusals*.

---

## The per-turn read

After `ground-status`, a turn reads:

- **the pack** — `tokens.md` is binding: every colour, font, radius and shadow on a screen comes
  from it, by name. `shell.html` frames every screen, drawn into each screen's own html. `strings/` gives the copy.
  The product is responsive when `tokens.md` records breakpoints under its `## Responsive` heading;
  a pack with no such heading, or one that records a fixed layout, says it is not, and a rebuild
  records it;
- **the standards** `.maister/docs/INDEX.md` lists for frontend, UI and UX — paths under
  `standards/frontend/` or `standards/design/`, or headings about components, accessibility,
  responsive layout, CSS or themes. Their rules bind the screens as the pack does;
- **installed design skills, best effort** — skills or tools in the session whose names or
  descriptions speak of design, UI, themes, tokens or a component library. Consult one for style
  guidance or throwaway mockup markup only, never to write production components. A consult that
  fails, or finds nothing, is skipped without a note.

What was bound goes in the turn's notes as one line: "Bound to the grounding pack (digest
`<first 8>`), 2 frontend standards and the shadcn theme." A deliberate departure from a token or a
standard is said in the screen's notes line or the turn's notes, with its reason.

---

## The notes a turn writes

The scripts return codes only; the turn writes the sentences into `.turn.json`'s `notes`:

- after building a missing pack: "Built the grounding pack at `<path>`; commit it so later turns and
  machines reuse it."
- after drawing on stale reference pages: "Drew on stale reference pages: <their titles>; run
  /maister:mockup-studio --ground to check and refresh them.", followed by "<n> other reference pages
  are stale too." when the pack has stale pages the turn did not draw on. Only the pages it drew on
  are named; the rest are a count;
- with a stale pack the turn drew on no stale page of: "The grounding pack is stale (<reasons>); run
  /maister:mockup-studio --ground to check and refresh it." — the reasons in words: which sources
  changed or went, or that the pack's schema is older than the plugin's;
- after adding a reference: "Added the reference `<slug>` to the grounding pack; commit it."
- after a `source-changed` refusal: "Drew <the screen> without a reference page: a source it shares
  with the pack changed since the seal; run /maister:mockup-studio --ground, then add the page on a
  later turn."

The manifest records the digest and the staleness either way.

**The pack is never committed by a turn.** It is written in place and the note asks the person to
commit it. A later close repeats that note only while `git status --porcelain -- <grounding>` still
lists a path under the pack. In a dispatched run's worktree, a pack nobody commits is lost when the worktree goes; the
note is the only mitigation, and the next turn elsewhere builds it again.
