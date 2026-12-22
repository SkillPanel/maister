# Turn contract

What one turn writes, the input files the model writes for it, and what to do when a script
refuses. The scripts take every shape below from `scripts/lib/shapes.mjs`, and the plugin's
interface file publishes the same declarations; this page is the reading of them a turn needs, and
the spelling the no-Node path writes by hand.

---

## Layout

Under `<task_path>/<output_subdir>/`:

| Path | Written by | Holds |
|---|---|---|
| `index.html` | `finish`, `shell` | the shell, in the mockups folder's root: one page that lists every version and shows its screens; a preview writes neither it nor its data |
| `viewer-data.js` | `finish`, `shell` | the shell's data, beside it: its keys are the shell's own and are not published; both files are written at every publish, whatever the version's format |
| `versions/index.json` | `finish` | the published versions, oldest first, and `latest` |
| `versions/.lock` | `finish` | held while publishing; a lock older than a minute is a crashed turn's and is reclaimed |
| `versions/vNNN/` | `begin` | one version; created exclusively, so two turns never share one; one no turn drew in (nothing but `style.css` and an empty `.draw/`), numbered below a version being published and not in the index, is removed by that publish |
| `versions/vNNN/manifest.json` | `finish` | the version's note, parent, screens and grounding (and, for a written version, its sections) |
| `versions/vNNN/<slug>.html` | `finish` | one page per screen (html); a bare page: the screen alone inside `#mockup-container`, with no title bar, tabs, annotations or script element, and an empty `#still` element before the container, which holds every motion still when the address ends in `#still`; a link to another screen is a plain link to `<slug>.html`; a phone screen's page holds the screen to 390 wide |
| `versions/vNNN/captures/<slug>-<width>.png` | the picture a screen's `captures` entry names | the screen's page as a picture at that width; the manifest never says whether the file exists |
| `versions/vNNN/index.html` | `finish` | the version's gallery page (html): a plain list of links to its screens, with a hand-over to the shell at the version, or its rendered page (written) |
| `versions/vNNN/scope.md` | the model | the written scope (written); kept, it is the version |
| `versions/vNNN/ascii-mockups.md` | the ASCII agent | the version's screens (ascii) |
| `versions/vNNN/prototype.html` | the model | the working page (prototype fidelity, kept after a refusal too) |
| `versions/vNNN/.mockups.json` | an older `finish` | the version's screen sources, in the flat manifest's shape: only a version written before `finish` stopped writing it carries one; `finish` writes it for no version now, and carry-over reads it when a version has it |
| `versions/vNNN/base/<reference>.html` | `finish` | the grounding pack's reference page a screen was built from, copied as it was when the screen was drawn |
| `versions/vNNN/style.css` | `begin`, the model, `finish` | an html sketch's version stylesheet: `begin` seeds it from `against`'s, the model completes it before any screen, and a publish writes it back joined with the groups' additions; kept for an html sketch, removed when a version of any other format or fidelity publishes |
| `versions/vNNN/.draw/` | `begin`, the model | the drawing folder: `<slug>.html` (one screen's markup alone), `<group>.json` (one group's screens) and the optional `<group>.css` (rules for components `style.css` lacks); `begin` makes it for every turn, and a publish removes it |
| `versions/vNNN/.turn.json` | the model | the turn's input; deleted when `finish` publishes |
| `versions/vNNN/.frames.json` | `frames.mjs` | the exported scenes; deleted when `finish` publishes |
| `<slug>.html`, `.mockups.json` | `finish` | the flat latest view (html; ascii has `.mockups.json` too), `.mockups.json` written from the version's screens |
| `ascii-mockups.md` | `finish` | the flat latest view (ascii) |
| `scope.md` | `finish` | the flat latest view (written) |

A version id matches `v` and three or more digits (`v001` … `v999`, then `v1000`). A slug is
lowercase letters and digits joined by single hyphens, never `index` or `prototype`. A version, once
in `index.json`, is never changed. Dot-files are the scripts' own; readers that count files skip
them.

**The flat view** is rewritten only by a publishing `finish`, from the version it publishes: each
page (or `ascii-mockups.md`) is copied beside `versions/`, `.mockups.json` is written there from the
version's screens as `finish` resolved them, and a flat page whose slug was in the previous latest
version but is not in this one is removed. A written version
publishes `scope.md` alone: the previous latest's pages, the flat `.mockups.json` and the flat
`ascii-mockups.md` are removed, and `scope.md` is copied beside `versions/`. A screens version
(html or ascii) removes a flat `scope.md` and otherwise works as above. No other file in the
folder is touched, so pages a workflow's intake imported there stay. Sources never point into
`versions/`.

**The gallery page.** `versions/vNNN/index.html` of an html version stays the turn's `gallery`
result. It is a plain page: the version's note, the link "Open all versions" to the shell at the
version, the screens as a list of plain links to their pages, and one script, after a publish, that
replaces the address with the shell's at the version — a hand-over to the shell at the version,
over a plain list of links to its screens, for a person whose scripts run. A preview's page carries
no script; the publish rewrites it with one.

**Opening the gallery.** A publishing `finish` of an `html` version, once it has printed its result,
opens `versions/vNNN/index.html` as a file in the default browser — a written version too, which has
one — unless the run's driver rules it
out. The run's state is `orchestrator-state.yml` beside `--record`, else in the task path. No state
file is no run, which opens; a driver absent or `terminal` opens; a cockpit, a dispatch, any other
kind or a state that cannot be read opens nothing. `--preview` and ASCII never open. No file records
it, and a failed open changes neither the result nor the exit code.

**INDEX rows** (`finish --index`) keep the columns `| ID | Type | Source | Description |`:
`screen:<slug>` and `component:<id>` rows whose Source is the flat page, or
`<subdir>/ascii-mockups.md#<slug>` for ASCII; behaviour lines are appended to the description as
`; behaviour: …`. A row is the studio's when its Source is the flat page or anchor of a slug in the
previous latest version or the new one; those rows are replaced in place, and every other row and
the text around the table are kept. `<subdir>/scope.md` is always a studio Source: a written latest
version writes one row, `scope:<version>` of Type `scope`, described by the scope's `#` title
("Written scope" when it has none), in place of the screen rows, and a screens latest removes it.

---

## The shell verb

`turn.mjs shell --task-path=<dir> [--subdir=<rel>]` writes `viewer-data.js` and then `index.html`
into a folder that already holds `versions/index.json`, under the lock, and no other file: a folder
of versions published earlier gets its shell from it. The result is `{ok, root, shell, data,
latest, versions}`: the absolute folder, the two absolute paths, the index's `latest` and how many
versions the data lists. Its own refusal is `shell-folder-unknown`; it also answers `index-locked`,
`index-malformed` and `folder-unwritable`.

---

## Who reads the pictures

A turn's pictures step (`turn.mjs capture`, planned and checked, run after publishing) takes the
screens' pictures into `versions/vNNN/captures/`: a desktop drawing at 1280 wide and a phone
drawing at 390, each a PNG at pixel ratio 1, at most 6,000 pixels tall and 2 MB. A screen the
step could not picture is reported with one of eight reasons: `missing`, `not-png`, `wrong-width`,
`too-tall`, `too-large`, `blank`, `no-browser-tool` or `browser-refused`. `blank` is a picture that is one colour
from corner to corner, which a page that never loaded gives: it is removed like any other that
fails, each file the check removed is listed in its `removed` with the reason and named in its
`close`, and `blank` is said only of a PNG whose pixels the check can read (eight bits a sample, not
interlaced), never of a browser's error page, which has marks. `no-browser-tool` is the session's word, passed to the check
as `--no-browser-tool`, and the check holds it to the probe `begin` reports as `shell_browser`: with
a shell browser tool on the machine it refuses, `capture-browser-tool-found`, checks nothing and
removes nothing, and the same check without the switch gives a picture still not there as
`missing`. `browser-refused` is the session's word that its real browser call was refused, passed as
`--browser-refused`; the probe neither runs nor overrules it. The pictures are not part of the result `finish` prints, and
the manifest declares them without saying whether a file is there. What says them is printed:
`finish`, publishing an html version, prints `pictures: {due}` beside its result, the pictures the
version declares, so the publish itself says the turn still owes this step; and the check prints
`close`, the sentences of the turn's closing words, and `summary`, one counted line that names no
screen, which a step's summary carries as printed. A turn that published an html version ends at
the check, wherever it runs. No step of another workflow is
rewired by this table.

| Reader | Reads | When | Reads today |
|---|---|---|---|
| The turn's last look | The pictures it has just taken | At the end of the turn, after publishing | yes |
| The shell's start view | The first picture each card's screen declares | When a version is opened, and when a served shell learns the file has arrived | yes |
| Any other viewer of the folder | The file each screen's `captures` names | When it draws the screen; a file that is not there means not pictured yet | by its own build |
| A check that sets a built screen beside its mockup | The picture of each final screen at its width | During verification | not yet |
| A before and after comparison | A screen's picture in a version and in the version built on | When a revise is reviewed | not yet |

---

## The input file, vNNN/.turn.json

Written by the model with its file tool, read by `finish` from that one place — never a link, never
reached through `..`. An html sketch also writes its stylesheet and its drawing folder, below.

| Key | Required | Holds |
|---|---|---|
| `note` | yes | the turn's note; `""` allowed |
| `format` | yes | `html`, `ascii` or `scope` |
| `fidelity` | yes | `sketch` or `prototype`; a prototype is html. A written turn is always recorded as `sketch`: `prototype` is not refused there, it runs as sketch |
| `against` | no | the version `begin` printed, copied as is (null on a first turn). Absent, `finish` builds on the index's `latest`, which is never a clickable version and which a concurrent turn may have moved |
| `scope` | no | the slugs the note set out to change or add (ignored for a written turn) |
| `grounding` | yes | `{digest, stale}`: the pack's digest (null without a pack) and whether it was stale |
| `areas` | no | the decision areas the screens answer, in order: `[{id, title, options: [{id, title, line?, screens: [<slug>, …]}]}]`, `line` the one line saying what the option is, which its gallery card shows, taken from the version built on when the turn sends none for that option; the slugs those of desktop screens of this version; never carried from the version built on, so a turn that sends none writes none, but for a clickable version, which then takes the ones of `against` |
| `reuse` | no | the version's component-reuse hints, a line each; absent, the list of the version built on is kept |
| `groups` | html sketch | the drawing groups' ids in drawing order, each a slug and none repeated; `[]` when the turn only drops screens. An html sketch with no `groups` is refused, and so is `groups` on any other turn |
| `screens` | ascii | the changed and new screens; refused on an html sketch, whose screens are its group files, absent for prototype, whose screens come from `.frames.json`, and ignored for a written turn |
| `drop` | no | slugs of `against`'s screens to leave out (ignored for a written turn) |
| `degraded` | no | reason codes from the skill's degradation table |
| `notes` | no | the lines the person reads |
| `prototype` | no | `prototype.html` when the turn wrote one |
| `clickable` | no | the `<area id>/<option id>` a prototype turn makes clickable: an option of `against`'s manifest `areas`. It needs `fidelity: prototype` and `against`; absent, the version is no clickable one |

An ascii screen is `{slug?, title, existing?, base?, phone?, annotations?, notes?, description?,
behaviour?, components?}`: `notes` the one line saying what the screen shows (whitespace folded to one space; an empty line writes no key, and a carried screen keeps its own), `annotations` a list of `{selector, note}` kept as sent and drawn nowhere, `behaviour` a list of lines, `components`
a list of `{id, description}` that become component rows. A screen with no `slug` takes `against`'s
slug for the same title, else a fresh one made from its title, with `-2`, `-3` … on a collision.

**An html sketch's screens** are its group files: `.draw/<group>.json` is `{screens: [entry, …]}`,
and a group entry is `{slug, title, existing?, base?, phone?, annotations?, notes?, description?,
behaviour?, components?, from?, replace?}`, the keys as above with `slug` required. The sent screens are the
entries in group order, and a slug in two groups is refused. An entry drawn whole has its markup in
`.draw/<slug>.html`: the screen's content alone, never a whole document (no `<!doctype`, `<html`,
`<head` or `<body` tag), no `<style>` element and none of the ids `still`, `mockup-container` and
`mockup-content`. An entry with `from` has no markup file: it takes the markup of the screen `from`
names, and that screen's `existing` and `base` unless it gives its own (the phone screen of a
desktop screen, `{slug, title, from: <desktop slug>}`, whose desktop screen keeps its `phone`). A
state or an option of a screen is also an entry with `from`, plus `replace`: a list of
`{region, html}` applied in order to the markup of the screen `from` names, a screen drawn whole in
this turn or carried from `against`. A `region` is a slug, and the element that carries
`data-region="<region>"` as an attribute of its start tag is replaced whole by `html`, or removed
when `html` is empty; a void element or a self-closed tag is the element alone, and any other runs
to the close of its own tag name, skipping comments and `<script>` contents. The screen is then a
full page, as one drawn whole. Each `html` is held to the checks above, and `replace` without
`from` is refused. Its styles are the version stylesheet: `style.css`, then each group's `.draw/<group>.css` in group
order.

**The drawing folder** is read by the input-file rule: `.draw/` is a folder, not a link; every file
in it is read at a fixed name made from a group id or a slug, each checked as a slug first, and
decoded strictly as UTF-8, and so is `style.css`; anything in `.draw/` that is not a regular file is
refused, whether a group names it or not. A file under `.draw/` that nothing read is warned of, and
goes with `.draw/` when the version publishes.

**`areas`** is refused at `finish` as `turn-file-malformed` when it names a screen the resolved version does not hold, names a phone screen, names one screen twice, or holds an area or option id that is not a slug or is repeated within its list. An area with no option that holds a screen, and an option with no screen, are left out of the manifest.

**A screen that changes an existing screen** names it in `existing`, by the name the product shows,
and names in `base` the slug of the grounding pack's reference it was built from, one `begin`
printed. A new screen carries neither. `finish --pack=<pack>` holds a sent screen's `base` to a
reference the pack records with its page, and copies that page into the version, on a preview too;
with `--root=<project root>` (the working directory when left out) it marks a changed screen whose
`base` reference is stale `base_stale: true`, and the shell names that page in the screen's notes
panel as possibly out of date, the plain gallery page in one header line; a carried screen keeps its `existing`, its `base` and the copy `against` holds. A version holding a
screen with `existing` and no `base` records the degraded reason `reference-missing`, whatever
`degraded` says. When `degraded` does not say it, `finish` also prints
`warnings: [{code: "base-missing", screens: [<slug>, …]}]` beside its result, naming the sent ones,
on a preview and on publishing; the warning is printed only, never written to a file.

**A sent screen that names no existing screen and is named as one** is warned of the same way.
With `--pack`, a sent screen with no `existing` whose title or slug folds to a reference's slug
or title is listed in `{code: "existing-missing", screens: [<slug>, …], references: [{screen:
<slug>, reference: <reference slug>}, …]}`, beside a `base-missing` entry when there is one. The
match is that fold alone, never a likeness. It records nothing and refuses nothing: the turn gives
the screen its `existing` and `base`, or says in its notes that the screen is new.

**A screen with a phone version** names it in `phone`: the slug of another screen of the same
version, drawn at 390 wide. That screen is a screen like any other, with its own slug, title, page,
tab and rows, and it carries no key that says so: a phone screen is one another screen names. A
screen with no `phone` has no phone design. A sent screen states its `phone` like its other keys,
and `finish` refuses one that names itself or a slug the resolved version does not hold
(`phone-unknown`); a carried screen keeps its `phone`, and loses it when the turn drops the screen
it names. The key is the same in an ASCII version. A written version has no screens, so a `phone`
is ignored with them, and a prototype's scenes name none.

**How the screens resolve.** `against`'s screens, when it has the same format, minus `drop`, with
each sent screen replacing the one of the same slug or adding a new one; across formats, exactly the
screens sent. In an html sketch a `from` then names a screen of the resolved version other than the
entry itself and not one taken from another, one level only (`from-unknown` otherwise), with its `replace` list applied to that markup (`region-unknown` when a region is missing, shared by two elements or never closed), and each sent
screen's styles are the rules of the version stylesheet its page can use: a rule is dropped only when
every selector of its list names a class or id the page does not hold (the template's own ids, and
`phone` on a phone screen's page, always count as held), and every other item is kept. A screen is
changed when it is new, or its title, markup or styles differ, so a stylesheet change that reaches a
sent screen changes it; for ASCII, every sent screen is changed. In a clickable version, whose
screens the working page renders, a screen is changed only when it is new or its title or its content
differs — the visible text and the values of its `alt`, `placeholder`, `value`, `aria-label` and
`title` attributes, with tags, `<style>` and `<script>` bodies, comments, classes, inline styles and the
shape of the whitespace left out — and one whose markup or styles alone differ is `restyled`. In an html sketch a carried screen
keeps its markup and takes the rules of the version stylesheet it can use, keeping as it was any
rule of its own the stylesheet no longer defines; when a rule it can use was added or changed it is
`restyled`, and stays unchanged. An empty result is refused, never an empty `screens` list on its own.
A written version has no screens: it resolves none, and a screens round built on it carries nothing
over, as any cross-format round does. A written turn reads `against` from `.turn.json`, and builds on
the latest when it is absent.

**An html sketch's warnings**, printed beside the result on a preview and on publishing and never
written to a file: `{code: "stylesheet-drift", screens: [<slug>, …], selectors: [{screen: <slug>,
selectors: [<key>, …]}, …]}` names each carried screen that uses a rule the new stylesheet added,
changed or removed against `against`'s — the screens the change restyles, and those keeping a rule it removed — (its `style.css`, else its screens' styles merged by
selector), when `against` is an html version, a rule's key being its selector list after the
preludes of the `@media`, `@container` or `@supports` around it;
`{code: "style-override", overrides: [{group: <id>, selector: <key>}, …]}` names each key of a
group's `.draw/<group>.css` that `style.css` defines too, with the group, in group order, since that
rule reaches every group's screens; `{code: "draw-file-unread", files: [".draw/<name>", …]}` names
each file under `.draw/` that nothing read.

---

## The written scope

A written turn's content is `versions/vNNN/scope.md`, which the model writes beside `.turn.json`.
`finish` reads it by the input-file rule (never a link, UTF-8 text) and keeps it, since it is the
version. This section is the one place its grammar, matching rules and check are written; the skill
refers here. (`begin` also prints `against_fidelity`, the fidelity `against` records and null on a
first turn, which a turn given no fidelity carries on at.) `begin` prints `against_scope`, the absolute `scope.md` of `against` when that is a
written version and null otherwise, so a written round starts from the earlier scope and a screens
round can read it as what the screens must show.

**Grammar** (line by line; CRLF read as LF; a leading byte-order mark dropped):

- **Fence.** A line that, after at most three spaces, starts with three backticks or three tildes
  opens a fence; the next line starting with the same marker closes it, and an unclosed fence runs to
  the end of the file. Nothing inside a fence, the two fence lines included, is a title, heading,
  item or continuation: it is prose of the lead or section it sits in.
- **Title.** The first line before the first section that starts with `# ` is the title, optional.
  An empty first `# ` line takes the title slot and leaves the scope with no title. Any other `# `
  line is prose.
- **Lead.** The lines before the first `## ` line, other than the title: prose, shown and never
  checked.
- **Sections.** A line starting with `## ` opens a section that runs to the next `## ` line; its
  heading is the rest of the line with whitespace collapsed. A heading empty after collapsing is not a
  section but prose. Headings are matched after collapsing, case-sensitively, and only at column 0.
- **Items.** A line in a section starting with `- ` at column 0, outside a fence. Any other line is
  prose.
- **Continuation.** Lines right below an item, indented by two or more spaces (spaces only; a tab
  makes prose), up to the next blank line, column-0 line or heading. One whose trimmed text starts
  with `- was:` is the item's **was line**; any other is joined to the item's text with one space. An
  indented `  ## x` right below an item is a continuation.
- **Mark.** An item whose text, once continuations are joined and leading whitespace trimmed, starts
  with exactly `[added] `, `[removed] ` or `[changed] ` carries that mark, and the tag leaves its
  text. Any other leading bracket is part of the text. A bare tag with nothing after it carries the
  mark and is refused as empty.
- **Was line.** Only a `[changed]` item has one, and it must have exactly one: the earlier text, the
  rest of the line after `was:`, trimmed. A `[changed]` item with two or more was lines is refused.
- **Text.** Item and was text are compared after collapsing whitespace, case-sensitively.

A marked round:

```
# Support inbox
## In scope
- [changed] Reply from the ticket view
  - was: Reply from the inbox
- Assign a ticket to a teammate
- [added] Snooze a ticket until a date
## Out of scope
- [removed] Bulk export
```

**Stripping.** The earlier scope a next round starts from, and the one `finish` compares against:
drop every `[removed]` item, the tags and the was lines, and keep the sections, their order and their
prose. A section left with no items stays.

**Section slugs** are the heading folded to a slug as screen titles are, with `section` for a
heading that folds to nothing and `-2`, `-3` … on a clash. They name the sections in `changed`,
`sections[].slug` and the page's anchors; matching never uses them.

**Check** (`finish`):

- always: no two sections share a heading; no two items of a section share a text; no item is empty
  after its tag; a was line only on a `[changed]` item, which has one;
- with no earlier scope (no `against`, or `against` is html or ascii): no item carries a mark;
- with an earlier scope E, per section of the new scope, with `E_h` the items of E's section of the
  same heading (none for a new or renamed section): an unmarked item is in `E_h`; an `[added]` item
  is not; a `[removed]` item is; a `[changed]` item's was text is in `E_h` while its new text differs
  from it and is not in `E_h`; every item of `E_h` is accounted for exactly once, kept, `[removed]`
  or quoted by one was line;
- a section of E absent from the new scope must have no items, so a renamed section keeps its old
  heading with every item `[removed]` and lists them `[added]` under the new one.

A scope that holds no item other than `[removed]` ones is refused `scope-empty`. The counts per
section are `items` (those not `[removed]`), `added`, `removed` and `changed`; `changed` lists the
slugs of the sections holding a mark, in order, and is `[]` with no earlier scope. An earlier
`scope.md` with a duplicate heading or item text, or an empty item, is refused `index-malformed` at
`finish`, naming each one and its line. `scope-marks-invalid` names the first five problems, each with its section heading and
item text, then "(and N more)".

---

## The files a turn writes

The no-Node path writes the first two by hand, exactly in these keys (`sections` optional); everything else here is
written by `finish` alone.

**`versions/vNNN/manifest.json`**

| Key | Type | Required | Notes |
|---|---|---|---|
| `version` | string | yes | `vNNN` |
| `created` | string | yes | ISO-8601 UTC, the clock captured at the turn's start |
| `note` | string | yes | `""` allowed; shown above the screens |
| `parent` | string or null | yes | the version built on |
| `format` | string | yes | `html`, `ascii` or `scope` |
| `fidelity` | string | yes | `sketch` or `prototype`; always `sketch` for a written version |
| `prototype` | string | no | `prototype.html` when that file exists; never for a written version |
| `areas` | list | no | the decision areas, as the turn file sends them, with each option's screens; never carried, but for a clickable version whose turn sent none, which holds those of the version it links to |
| `reuse` | list of strings | no | the version's reuse hints; carried from the version built on when the turn sends none |
| `clickable` | object | no | `{version, area, option}`: on a clickable version, the version, area and option it makes clickable; never on any other |
| `screens` | list | yes | `{slug, title, changed, restyled?, live?, behaviour?, existing?, base?, base_stale?, phone?, page?, notes?, captures?}`; `restyled` is `true` on a carried screen the version stylesheet restyled, and on a clickable version's screen whose content is the same and whose markup or styles differ, its picture taken again, and absent otherwise; `page` is `<slug>.html`, present when the page is bare; `notes` the screen's notes line; `captures` a list of `{width, file}`, one entry, 390 when another screen names this one as `phone` and else 1280, the file `captures/<slug>-<width>.png`; `live` is `prototype.html#<slug>`; `existing` the product's screen the screen changes and `base` the reference it was built from, kept at `base/<base>.html`; `base_stale` `true` on a changed screen whose reference was stale when it was drawn, and absent otherwise; `phone` the slug of the screen's phone version, another screen of this list; empty for a written version |
| `sections` | list | no | a written version's sections, `{slug, title, items, added, removed, changed}`, the last four a count each, in the order of the scope |
| `grounding_digest` | string or null | yes | null when there was no pack, and for a written version |
| `grounding_stale` | boolean | yes | |
| `degraded` | list | no | reason codes; absent when there are none |

**`versions/index.json`** — `{latest, versions, bookmarked?}`. `latest` is the version published
last (null before the first). Each entry of `versions`, oldest first, is
`{version, created, note, parent, changed, restyled?, format, clickable?}`, `changed` the changed slugs (the slugs of the
sections holding a mark, for a written version), `restyled` the screens the version
restyled without changing them, written only when there are any, `format` the version's format, and `clickable` the
link of a clickable version, as its manifest holds it: a clickable version leaves `latest` where it
was, writes no flat view and no INDEX rows, and is never the version a turn builds on by default. Entries from
before `format` existed carry none, and a reader then takes the manifest's. `bookmarked` is edited by
hand only and kept as found. By hand: read the file (or start from `{latest: null, versions: []}`),
append the entry — with its `format`: `ascii` for the ASCII fallback, `scope` for a written version —
set `latest`, and write it whole.

**`.mockups.json`**, flat — `{latestId, mockups}`, each mockup `{id, title, html, css, annotations}`
with `id` the slug; `latestId` is the first changed slug, else the first screen. `finish` writes it
beside `versions/` from the published version's screens, and into no version folder. A screen's
`annotations` are the ones its turn sent; a carried screen keeps its own only when the version built
on has its own `.mockups.json`, and otherwise has none; a sent screen's `css` is the styles its page
inlines. Carry-over between html versions reads the version built on: its own `.mockups.json` when it
has one, else each screen's page, the styles and markup inside `#mockup-container`. A written
version has none, and the no-Node path writes none: its ASCII version carries its screens in
`ascii-mockups.md` and its manifest.

**`turn-result.json`** (`finish --record`, the workflow's node only) — `{version, against, screens,
changed, restyled?, notes, degraded?, format, fidelity, task_path, output_subdir, gallery}`: `screens`,
`changed` and `restyled` slug lists, `restyled` only when it lists any, `task_path` the target relative to the project root, `gallery` the version's
`index.html` relative to `task_path`, null for ASCII. For a written version `screens` is `[]`,
`changed` holds section slugs and `fidelity` is `sketch`. It is the turn's return value, and what a
driver reads beside the node's values.

**The node's values**, printed by `finish` as `values` — `version`, `against`, `screens` and
`changed` comma-joined, `degraded` a boolean, `notes_count` a decimal string, `format`, `fidelity` —
recorded unchanged by the workflow's node. For a written version `screens` is `""`, `changed` the
section slugs comma-joined and `format` is `scope`.

---

## Refusals

Exit 1 prints `{ok: false, code, message}`; the message says what happened, what landed and what to
do. Exit 2 is a usage error or an unexpected failure, a message on stderr: correct the command, or
report the failure. The write primitives' own codes are always reported as `folder-unwritable`.

| Code | Raised by | Recovery |
|---|---|---|
| `turn-unrecorded` | `begin` | The task path is a `mockup-studio` record folder (under `.maister/tasks/mockup-studio/`, holding a run's state) and the call names no run that records the turn: no `--record`, or one whose folder holds no run's state. Nothing was written, and no version was allocated. A typed turn goes to the workflow engine, which starts a run with that folder as its `task_path`; a run's own step passes `--record`, the `turn-result.json` in its run folder. Any other folder needs no `--record` |
| `against-unknown` | `begin` | The `against` given is not in `versions/index.json`, and nothing was written. Begin again with a version the message lists, or with no `against` to build on the latest |
| `version-exists` | `begin` | Another turn took that number first; nothing was written. Run `begin` again, which allocates the next free number |
| `index-malformed` | `begin`, `finish` | `versions/index.json` cannot be read as the version list — or, at `finish`, the manifest of the version built on, that html version's `.mockups.json` when it has one (unreadable, or lacking a screen) or else a page of one of its screens (missing, unreadable, or not in the frame `finish` drew it in, each named), or the earlier `scope.md` of a written version (missing, unreadable, or holding a duplicate heading or item text or an empty item, each named), cannot be read; nothing was written. Repair the file the message names, or restore it from version control, then run the same command again; at `finish` you may instead build on another version. Never delete the index: it is the only list of what was published. A carried html page must keep the frame `finish` drew it in |
| `folder-unwritable` | `begin` | The `versions/` or version folder could not be created, and nothing was written; or the version folder was created and its `.draw/` or seeded `style.css` could not be written, which leaves the folder as a gap, never reused. Make the target folder writable and begin again |
| `version-unknown` | `finish` | No such version folder: `begin` was not run, or a different id was passed. Run `begin` and finish the id it prints |
| `version-published` | `finish` | That version is already in the index, so it was published before. Nothing was written; begin a new version for further changes |
| `turn-file-missing` | `finish` | `.turn.json` is not in the version folder — or, for prototype fidelity, `.frames.json`, for ascii, `ascii-mockups.md`, for a written turn, `scope.md`, and for an html sketch `style.css`, or the `.draw/<slug>.html` of an entry with no `from` (every such screen named, by group and slug). Nothing was written; write the missing file (run the export, or dispatch the ASCII agent) and finish again |
| `group-missing` | `finish` | `groups` lists a group with no `.draw/<group>.json` (each named), or `.draw/` is gone. Nothing was written and the input files are kept; write the group's file, or take the group out of `groups`, and finish again |
| `from-unknown` | `finish` | A group entry's `from` names a screen the version does not hold (the message lists those it holds), the entry itself, or a screen taken from another. Nothing was written and the input files are kept; name a screen drawn whole, or draw the entry whole and leave `from` out, and finish again |
| `region-unknown` | `finish` | A `replace` entry's `region` is carried by no element of the `from` screen's markup, by two, or by one that never closes (the message names the screen and the region). Nothing was written and the input files are kept; mark exactly one closed element of the `from` screen with `data-region`, or draw the entry whole, and finish again |
| `turn-file-malformed` | `finish` | An input file is a link, not JSON or not the declared shape, or `scope.md` is a link, not a file, unreadable or not UTF-8 text; or it asks for a prototype in ascii, has no screens for ascii, builds on a version that is not published, names `clickable` without `fidelity: prototype`, without `against`, or naming no option of `against`'s `areas`, or gives a screen a `base` that is no slug or, with `--pack`, no reference the pack records with its page (the message lists those it records). For an html sketch also: `screens` in `.turn.json`, no `groups` key, `groups` on any other turn, a group id that is no slug or is listed twice, a group file not in its shape, a slug in two groups, an entry with `from` and a markup file, a `replace` without `from` or with a region that is no slug, markup (replacement html included) that fails a check above (named with its file and the reason), anything in `.draw/` that is not a regular file, or a drawing file or `style.css` that is not UTF-8. Nothing was written and the files are kept; correct them as the message says and finish again |
| `slug-invalid` | `finish` | A slug in `screens`, `drop` or `scope`, or a screen's `phone`, is not a slug, is reserved, or two screens name the same one. Nothing was written; correct the slug in `.turn.json`, or leave it out to have one made from the title, and finish again. A group entry's slug, which is required, is corrected in its `.draw/<group>.json` |
| `screens-empty` | `finish` | Carry-over, `drop` and the sent screens leave nothing. Nothing was written; send at least one screen, or drop fewer, and finish again |
| `phone-unknown` | `finish` | A sent screen's `phone` names the screen itself, or a slug the version does not hold once carry-over, `drop` and the sent screens are resolved. Nothing was written and the input is kept; send the phone screen in the same turn, name a screen the version holds, or leave `phone` out, and finish again |
| `scope-empty` | `finish` | The written scope holds no item other than `[removed]` ones. Nothing was written and the input is kept; add at least one item to a `##` section, and finish again |
| `scope-marks-invalid` | `finish` | The written scope breaks the check above: a duplicate heading or item, an empty item, a was line misplaced or missing, a mark with no earlier scope, or marks that do not match `against`'s stripped scope. The message names the first five problems and "(and N more)". Nothing was written and the files are kept; correct `scope.md` as the message says (or build on another version), and finish again |
| `shell-folder-unknown` | `shell` | The folder has no `versions/index.json`, so no turn has published into it. Nothing was written; pass the task folder and `--subdir` of a mockups folder, or publish a first version with a turn |
| `index-locked` | `finish` | Another turn is publishing into this folder. Nothing was written; run `finish` again in a moment |
| `folder-unwritable` | `finish` | Before publishing: nothing was published and the input is kept; make the folder writable and finish again. **During publishing, the message lists what already landed; once the index entry has landed the version is published — never run `finish` for it again.** Fix the permissions and run the next turn, which rewrites the flat view and the rows |
| `sources-file-missing` | `ground-seal` | No `.sources.json` in the pack folder and no input file in `.sources/`; nothing was written. Write the list of sources and images there and seal again |
| `sources-file-malformed` | `ground-seal` | `.sources.json` is a link, not JSON, not the declared shape, or names an absolute or `..` path; or it lists a reference with no page in `reference/`, no source, or a slug that is none or is used twice; or, in a refresh, an input file (`.sources/<group id>.json`) names a page the plan does not draw, an image, or a source other than through its pages. Nothing was written and the file is kept; correct it and seal again |
| `source-missing` | `ground-seal` | A listed path is not a file under the project root, or a `package-lock.json` entry names a package the lockfile lacks. Nothing was written; correct the path or drop the entry and seal again |
| `pack-not-cleared` | `ground-seal` | A pack sealed before was not cleared for this build: no `ground-clear` ran, so nothing proves its files were written afresh — a pack patched in place, or one fresh from a clone or checkout, whose file times prove nothing. Nothing was written and the input file is kept. Run `ground-clear`, build every file again from the sources, as `grounding-pack.md` § *Building afresh* says, write `.sources.json` and seal again |
| `pack-not-rebuilt` | `ground-seal` | A pack file is older than the build's `ground-clear`, so it was carried over (copied back with its times kept) rather than written for this build; the message names them. In a refresh, only the pages it draws are held to this, and a planned page that was neither drawn nor dropped is refused the same way. Nothing was written and the input file is kept. Build those files afresh from the sources (delete one the build no longer makes), and seal again — never touch a file to pass the check |
| `folder-unwritable` | `ground-seal` | `grounding.json` could not be written; the input is kept. Make the pack folder writable and seal again; a turn meanwhile draws as `grounding-unavailable`. When the message says the pack is sealed, only the build marker was left: delete `.build-started` by hand and never commit it |
| `reference-file-missing` | `ground-add` | No `.reference.json` in the pack folder; nothing was written. Write the reference's slug, title and sources there and add again |
| `reference-file-malformed` | `ground-add` | `.reference.json` is a link, not JSON or not the declared shape; or its slug is none or one the pack already records, the pack holds no `reference/<slug>.html`, it names no source, or a source is an absolute or `..` path. Nothing was written and the file is kept. Correct it as the message says — write the page first, or name the page otherwise; a reference the pack already has is drawn again only by a refresh — and add again |
| `pack-unsealed` | `ground-add`, `ground-diff` | The pack has no `grounding.json`, or a build was started and never sealed, so there is no sealed pack to add to or check. `--ground` skips its check and goes on to the plan. Nothing was written and the file is kept. Build the pack and seal it; add the reference then, if the build did not cover the screen |
| `source-missing` | `ground-add` | A listed source is not a file under the project root. Nothing was written; correct the path or drop the entry and add again |
| `source-changed` | `ground-add` | A listed source is one the pack already records, and it has changed since the pack was sealed: the pack is stale for the screen this page pictures. Nothing was written and the file is kept. A turn deletes the page it wrote and draws the screen without its reference, as `reference-missing`; `$maister:mockup-studio --ground` checks or redraws the pack, and the page is added on a later turn |
| `check-file-missing` | `ground-reseal` | No `.diff-check.json` in the pack folder, so no `ground-diff` ran or its record was used. Nothing was written. Run `ground-diff`, dispatch the checkers, and re-seal again |
| `check-answers-malformed` | `ground-reseal` | A `.checks/<group id>.json` is a link, not JSON or not `{pages: [{slug, visible, why}]}`, or names a slug the diff did not check. Nothing was written and the files are kept. Have that group's checker write its answers again, and re-seal |
| `diff-outdated` | `ground-reseal` | A source changed after its diff was taken, so the answers are about other content. Nothing was written. Run `ground-diff` again, dispatch the checkers again, and re-seal |
| `folder-unwritable` | `ground-add` | `grounding.json` could not be written; the reference was not recorded and the input is kept. Make the pack folder writable and add again |
| `not-a-pack` | `ground-clear` | The folder holds files but neither `grounding.json` nor a build marker, so it is not a grounding pack, and nothing in it was deleted. Check `--pack` names the pack folder; empty the folder yourself only if it really is the pack |
| `folder-unwritable` | `ground-clear` | The pack folder could not be read, cleared or marked; the message says how far it got. Make it writable and run `ground-clear` again, then build every file |
| `frame-not-planned` | `ground-frame` | No build is under way whose plan checks the frame, so there is nothing to decide. Nothing was written. Take the plan with `ground-status`; run `ground-frame` only after `ground-clear --plan` cleared for a plan whose `frame_check` is true and its frame agent returned |
| `sources-file-missing` | `ground-frame` | The frame agent left no `.sources/frame.json`, so there is nothing to compare. Nothing was decided. Have the frame agent write its sources and facts there, and run `ground-frame` again |
| `sources-file-malformed` | `ground-frame` | `.sources/frame.json` is a link, not JSON, not the declared shape, or records no `frame`; the message gives the shape. Nothing was decided: a file that cannot be read does not mean the frame changed. Put the same facts in that shape and run `ground-frame` again |
| `folder-unwritable` | `ground-frame` | The build marker could not be written, or the pages could not be cleared for a full rebuild; the message says which. Make the pack folder writable and run `ground-frame` again |
| `base-unknown` | `ground-status` | `--state` could not be read as a run's state, or the base commit it records is not a commit git can read in the project (history rewritten, no repository). Nothing was written. The run cannot tell which sources it changed: leave the pack as it is and refresh it with `--ground` if the change touched it |
| `grounding-malformed` | `ground-status`, `ground-add` | `grounding.json` exists but cannot be used. Nothing was changed. A turn draws without the pack (`grounding-unavailable`) and its note says to run `--ground`, which rebuilds the pack whatever its state |
| `ground-no-question` | `ground-ask` | The plan is not a full rebuild of a pack that is there, so there is nothing to ask. Nothing was written. Go on with `--ground` without asking |
| `prototype-missing` | `frames.mjs` | No `prototype.html` in the version folder. Write it, or fall back to sketch screens (`render-failed`) |
| `script-missing` | `frames.mjs` | Not exactly one classic inline `<script id="mockup-scenes">` — none, two, a module or a `src`. Fix the page and export again, or fall back to sketch (`render-failed`) |
| `scenes-invalid` | `frames.mjs` | `scenes` is not a non-empty list of maps with a distinct valid slug id and a title, an id is reserved (`index`, `prototype`), or a scene's annotations or behaviour are not lists. Fix the scenes script in `prototype.html` and export again, or fall back (`render-failed`) |
| `render-touches-dom` | `frames.mjs` | `render` reads a browser global. Fall back to sketch screens with the degraded code `render-touches-dom`; the page's own runtime script is where DOM work belongs |
| `render-timeout` | `frames.mjs` | The script or a `render` ran past two seconds — a loop, or an async render. Fall back (`render-failed`); `render` must return synchronously |
| `render-not-string` | `frames.mjs` | A `render` returned something other than a string, a Promise included. Fall back (`render-failed`) |
| `render-threw` | `frames.mjs` | A `render` threw, or there is no `render`. Fall back (`render-failed`) |
| `folder-unwritable` | `frames.mjs` | `.frames.json` could not be written. Fall back (`render-failed`) |
| `root-missing` | viewer `start` | The folder to serve does not exist; nothing started. Run `begin` first, or pass the folder that holds `versions/` |
| `ports-busy` | viewer `start` | 3847–3850 are all taken; nothing started. Open the pages by `file://` path, or skip the look pass with a note |
| `folder-unwritable` | viewer `start` | The viewer could not record its pid file and has already ended. Make the folder writable, or skip the look pass with a note |

**Falling back from a prototype.** A `frames.mjs` refusal writes nothing, but an older
`.frames.json` from an earlier attempt stays: delete it before `finish`, write the sketch screens
as `style.css` and `.draw/` files with `groups` in `.turn.json`, set `fidelity: sketch` and add the
degraded code. `prototype.html` is kept, and
the manifest still names it.
