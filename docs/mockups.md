# Mockups

For people who draw UI mockups with Maister, on their own or inside a workflow: what a turn draws,
where the versions go, how to look at them, and how the grounding pack keeps screens in your
product's style. The flags are in the [Command Reference](commands.md).

## One turn, one version

`/maister:mockup-studio` draws one new version of a set of mockups per call. That call is a
**turn**. A turn never asks a question: not which format, not whether the screens are right. It
draws, writes the version and stops. When you want changes, run another turn with a note saying
what to change; the earlier versions stay as they were.

```
/maister:mockup-studio "Settings page with a notifications section"
/maister:mockup-studio --turn "Move the save button into the header" --task=.maister/tasks/mockup-studio/2026-11-18-settings-page
```

A turn carries forward the screens of the version it builds on and redraws only what the note (or
`--scope`) changes or adds. A screen keeps its name (its slug) from one version to the next.

**The next turn.** Each turn closes with the exact command for the next one,
`/maister:mockup-studio --turn "<note>" --task=<folder>`, with `--subdir=<subdir>` added when the
versions are not in the default folder. Use that command: a second bare `--turn` from the project
root starts a new set at `v001`. By default the next turn builds on the latest version;
`--against=v002` builds on an earlier one instead.

**Prototype fidelity.** `--fidelity=prototype` also writes a working `prototype.html`, whose scenes
become the version's screens. Without it, a first turn draws static pages (`sketch`), and a later
turn keeps the fidelity of the version it builds on: a note on a prototype gives the next
prototype, and `--fidelity=sketch` goes back to static pages.

**Source material.** `--context=<dir>` hands a turn a folder inside the project, such as PDFs,
images, a spec or notes. The turn reads it for what the screens show and say, and changes nothing
in it. A folder that is not there is skipped, and the version's notes say so.

## Where the versions go

A turn started on its own gets a folder of its own, `.maister/tasks/mockup-studio/<YYYY-MM-DD-slug>/`,
named from the note. Every turn is recorded as a small run with its own record folder there; the
next turn on the same set keeps writing into the first turn's folder, so one folder holds one list
of versions however many turns wrote it. With `--task=<dir>` naming another workflow's task folder,
the turn draws there with no record of its own: it belongs to that workflow's task.

Under the folder, in `analysis/mockups/` unless `--subdir` says otherwise:

```
index.html              # the shell: open this file
viewer-data.js          # what the shell shows, written beside it
versions/
  index.json            # the published versions, oldest first, and which is latest
  v001/
    manifest.json       # the note, the version it built on, its screens, notes lines, reuse hints and areas
    index.html          # the version's gallery page, which hands over to the shell
    <screen>.html       # one page per screen
    style.css           # an HTML sketch's stylesheet, shared by its screens
    captures/           # one picture per screen, <screen>-<width>.png
    base/               # the current screen a changed screen was drawn from, as it was then
    prototype.html      # prototype fidelity only
    scope.md            # a written scope only; its index.html renders it
  v002/
    ...
<screen>.html           # the latest version's pages
.mockups.json           # the latest version's screens, written here and not into its version folder
```

An ASCII version holds `ascii-mockups.md` instead of the pages, and the latest view is
`ascii-mockups.md` beside `versions/`. A written scope holds `scope.md` and its rendered
`index.html`, with no pages, and the latest view is `scope.md` beside `versions/`. A version is never changed after it is written. The pages
beside `versions/` are always the latest version's.

**How an HTML version is drawn.** A turn writes one stylesheet for the version, `style.css`, started
from the version it builds on, and then a file per screen: the screen's markup alone, in a drawing
folder of the version that is gone once the version is published. Publishing puts each page back
together and gives it only the rules from the stylesheet that page can use, so a page is still one
self-contained file. The screens are drawn in groups, such as one decision area or one page with its
states: with four or more screens in two or more groups, a drawing agent (`mockup-screen-drawer`)
draws each group, up to six at once, and the turn waits for all of them before it publishes. A
smaller turn, or a session that cannot start agents, draws the groups itself, one after another.
A state or an option that differs from another screen in one part, such as an empty list or a second
layout of one block, is taken from that screen with only that part replaced, so it is still a full page.

## What a page and a manifest hold

**A page is the screen alone.** A screen's page, `<screen>.html`, holds the screen and nothing
around it: no title bar, no tabs, no annotation toggle and no script, so it draws the same wherever
it is opened. A link from one screen to another is a plain link to that screen's page. Annotations
travel only with the screens a turn sends: the latest view's `.mockups.json` keeps them as sent, a
screen carried into the next version unchanged has none, and no page draws them.

**Notes lines and reuse hints.** A screen says what it shows in one line, its notes line, and the
turn gives the version's component-reuse hints as a list, one line each. Both live in the version's
`manifest.json` (`notes` on a screen, `reuse` on the version), where any viewer of the folder reads
them. The version's own `note`, the words of the turn, is a separate key and stays as it was. A turn
that sends no reuse hints keeps the list of the version it built on.

**Areas and options from a design.** When a turn is given a design's decision areas file, the
manifest groups the screens it draws under each area and option (`areas`), with the slugs of the
screens that draw each. A turn given none writes none; the list is never carried to the next
version. A phone screen is not listed: it belongs to the screen that names it.

**An older version** keeps the pages it was drawn with. A version drawn by plugin 3.0.0 or earlier
can show its old title bar, toggle and tabs inside the frame of the shell, because the shell shows
each page as its files are; the manifest of a version drawn before these keys simply lacks them.
Such a version has no pictures: its cards show "Not pictured yet", and `--capture` declines it,
since its manifest declares none. A folder whose versions were all drawn before the shell has no
`index.html` until the next turn publishes there, or until `--shell` writes it.

## The shell

Every turn that publishes writes the shell into the mockups folder's root, as `index.html` with
`viewer-data.js` beside it, for every format. Open `index.html` in any browser: it lists every
version of the folder and shows its screens, and it needs no server and no network. It stores
nothing: no cookie, no local storage and no file.

- **The bar.** When the mockups folder sits in a run, with HTML pages on, the bar opens with the
  title of the run, a link to its dashboard, then "Mockups" and the "Pages" menu, which lists the
  run's pages so a reader moves from the mockups to the specification or the plan and back. The
  viewer reads the run's data from beside it, so it still opens from a plain file. A folder outside
  a run shows "Mockups" as plain text and no menu. The title and the menu stay on every view,
  Compare included: when the window is too narrow for them and the viewer's own controls on one
  row, the controls take a second row under them.
- **The list.** The areas of a design are headings and their options are rows; an option with
  several screens shows them as indented rows. Screens that sit in no option come last under
  "Other screens", and a version with no areas lists its screens under "Screens". A filter narrows
  the list, and the list folds away to give the stage more room.
- **The start view.** A version opens at a card for each screen, with its picture and its notes
  line, or for an option of a decision area, the option's own line; a screen with no picture yet
  shows "Not pictured yet".
- **A screen.** The screen's page is framed at 1280 wide for a desktop drawing and 390 for a phone
  drawing, shown fitted to the room or at 100%. A screen with a phone version has a Phone side, so
  a phone version is not a row of its own.
- **Compare.** The options of one area side by side, and a screen added from the list; a screen
  outside any option compares with the screens you add.
- **The notes panel.** The screen's notes line, its behaviour lines and what changed in the
  version, with the version's note and reuse hints. On the Phone side the line is the phone
  version's own when it has one. When the screen changes one the product
  already has, the panel names it and links the kept copy of the current screen; a screen that
  names the product's screen with no copy says "Not from the current screen".
- **A prototype.** Each scene is shown Live, as the working prototype, or Still, as its page.
- **The version picker.** Picking a version opens it at the screen of the same name when it has
  one. An ASCII version or a written scope opens its document.
- **A clickable version.** A version drawn to make one direction clickable is not in the version
  picker or the version list. It sits as a "Clickable" line under the option it makes clickable,
  in the version that holds that option, and opens its prototype page. The latest version stays the
  one the picker and the pages beside `versions/` show.
- **Phone width.** The shell has a layout of its own on a narrow window, with a back button in
  place of the list. There a screen with a phone version opens on its Phone side, and the switch
  still reaches the desktop drawing.

**Keys.** `/` filters, `j` and `k` move to the next and previous screen, `[` folds the list, `p`
swaps desktop and phone, `f` swaps fit and 100%, `c` compares, `n` opens the notes, `v` the
versions, `t` swaps light and dark, `?` lists the keys and `Esc` closes whatever is open. A key does
nothing while the filter holds the caret.

**The address.** The shell's place is in the address after the `#`:
`#<version>/<screen>/phone/notes`. The version is always there once one is in view; the screen when
one is; `phone` when the Phone side is shown; `notes` when the panel is open. Copy the address to
send a place to someone with the folder, and the browser's Back and Forward move through the
versions and screens you visited. An empty or unknown address opens the latest version's start
view. Compare, the fit choice, the filter, the folded list and light or dark are held while the page
is open and nowhere else.

**The gallery page.** `versions/vNNN/index.html` stays the page a turn opens for you at the
terminal. It hands over to the shell at that version, so the browser's Back does not return to the
hand-over. With scripts off, and in a preview, it is a plain list of the version's screens as links,
each marked "Changed" when it changed, with "Phone" as a link to a screen's phone version, and a
link "Open all versions".

**Staying current.** Opened through the local server, which `/maister:mockup-studio --view` starts
for a folder and `--view --stop` ends, the shell asks the server at an interval. When a turn
publishes a new version it says "`<version>` is ready · Show" without moving you, and pictures
that were not there yet appear as they arrive. The server ends by itself when idle, and an open
shell keeps it running. Opened from a file, the shell asks nothing.

**A folder of older versions.** A folder whose versions were published before the shell existed
gets one with `/maister:mockup-studio --shell`: it writes `index.html` and `viewer-data.js` and
changes nothing else. The next turn that publishes there writes them too.

## The pictures

After a turn publishes an HTML version, it takes a picture of each screen it changed, copies the
pictures of the screens it did not change from the version it built on, takes the ones that version
has no picture for, as after a version with no pictures, and reads the new pictures
as its last look at the result. This is part of every turn, whether you run the studio yourself or
a workflow step draws the screens: the step's summary says how many pictures were taken and copied
and, for any screen left without one, how many and why, in the words of the turn's own check. The pictures sit in the version's `captures/` folder, named
`<screen>-<width>.png`; a prototype's scenes are pictured from their still pages. A published
version is never changed, so a fault the look finds is said in the closing message and the next
turn fixes it.

- **Size.** A desktop drawing is pictured at 1280 wide and a phone drawing at 390, each as a PNG at
  a pixel ratio of 1, at most 6,000 pixels tall and at most 2 MB. A picture that is not a PNG, has
  another width, is too tall, is too large or is one flat colour is removed, and the closing
  message says which file was removed and why.
- **Not pictured.** A screen can end with no picture, for one of eight reasons: `missing` (no file was
  written), `not-png`, `wrong-width`, `too-tall`, `too-large`, `blank` (the picture is one colour
  from corner to corner, as when the page never loaded) `no-browser-tool` (the session had
  none) or `browser-refused` (the session refused the browser call). The closing message names each such screen and its reason.
- **With no browser tool**, the version is still published, the message says "No browser tool in
  this session" and how many screens were not pictured, and the version is not marked as degraded.
  A turn cannot give that reason on a machine where a browser tool it runs from the shell is
  installed: the check refuses it, and a picture that was not taken is then reported as `missing`.
  Which browser tools Maister can use is in [Configuration](configuration.md).
- **One real call first.** Before a turn decides there is no browser, it tries one real call; only a
  call the session refused is `browser-refused`, and a call that ran and failed is not.
- **Taking them again.** `/maister:mockup-studio --capture` runs the same step for a published HTML
  version, by default the latest; `--screens=<slug>,<slug>` limits it to those screens and
  `--retake` takes the named ones again even where a file is already there.

Who reads the pictures:

| Reader | Reads | When | Reads today |
|---|---|---|---|
| The turn's last look | The pictures it has just taken | At the end of the turn, after publishing | yes |
| The shell's start view | The first picture each card's screen declares | When a version is opened, and when a served shell learns the file has arrived | yes |
| Any other viewer of the folder | The file each screen's `captures` names | When it draws the screen; a file that is not there means not pictured yet | by its own build |
| A check that sets a built screen beside its mockup | The picture of each final screen at its width | During verification | not yet |
| A before and after comparison | A screen's picture in a version and in the version built on | When a revise is reviewed | not yet |

## HTML, ASCII or a written scope

Mockups come in three kinds:

- **HTML** (the default): one page per screen and a gallery page per version. When you run a turn
  in your terminal, it opens that version's gallery page, `versions/vNNN/index.html`, in your
  default browser, and that page hands over to the shell at the version. The closing message names
  the path too, so you can open it by hand.
- **ASCII**: the screens as text in `ascii-mockups.md`, readable in the terminal. ASCII shows layout
  and placement, nothing about style.
- **Written scope**: no screens, only text. The version is `versions/vNNN/scope.md`: a title, `##`
  sections and `- ` items saying what is in and out. Finish renders it into
  `versions/vNNN/index.html`, with the marks highlighted. Written against an earlier written
  version, each changed item is marked `[added]`, `[removed]` or `[changed]`, and a `[changed]`
  item carries a `was:` line quoting the earlier text; the studio refuses marks that do not match
  the earlier scope. Built on a screens version, or first, the scope has no marks. A written scope
  is chosen per turn with the format `scope`, never as the project's `mockup_format`.

Set the project's default with `mockup_format` in `.maister/config.yml` (`html` or `ascii`; see
[Configuration](configuration.md)). `--format` overrides it for one turn, and is the only way to
ask for a written scope. Every workflow step that
draws mockups reads the same setting.

When the local server is running for a folder that has a shell, its address opens the shell. For a
folder with no shell it opens the latest version: `ascii-mockups.md` for an ASCII version,
`scope.md` for a written scope that has no `index.html` (one written without Node), and
`index.html` otherwise.

**Looking at the shell needs no browser tool.** The shell and the gallery page are files: open them in any browser.
A browser tool in the session is only used for the turn's own look pass, where it opens the new
pages, fixes what looks wrong and looks once more, and to take the version's pictures. Without one,
the pages are still written, just not looked at and not pictured by the turn, and the closing
message says so. Which browser tools Maister can use is
in [Configuration](configuration.md).

## The grounding pack

A mockup looks like your product only when it is drawn from your product's own values. The
grounding pack in `.maister/docs/design-context/` holds them, harvested once from the code so every
turn draws from the same values:

| File | Holds |
|---|---|
| `tokens.md` | The resolved values: colours with their token names, font families and sizes, spacing, radii, shadows, and what a primary button, a card or an input look like, by the class or component name your code uses; and how your product lays out by width (its breakpoints, and what the shell does on a phone) |
| `shell.html` | Your app shell as one still page (header, navigation, sidebar, content frame); every screen is drawn inside it |
| `strings/` | Copy from your i18n strings, so screens show realistic text rather than placeholder |
| `reference/` | Existing screens drawn as still pages, one per screen, each recorded with the source files whose markup, copy or style it shows; a file that holds logic alone is not recorded. A mockup that changes one of these screens starts from its page |
| `grounding.json` | What the pack was built from, and which files back which reference page, so a turn can tell when it has gone stale and for which screens |

Images such as logos and screenshots stay where they are; the pack records them by path. The pack
is meant to be committed with the project.

**When it is built.** The first turn in a project builds the pack when it is missing, whatever the
project looks like (a project with little UI gets a pack with what there is), and its notes ask you
to commit it. After that, a turn uses the pack as it is and never refreshes it. When one of the
files the pack was built from has changed, the turn still draws on its pages and says the pack is
stale: its notes name the stale reference pages it drew on and count the others, and the shell's
notes panel says of each such screen that its reference page may be out of date. Most changes to a
file never reach what its page shows, so the turn leaves the check to `--ground`.

**Mockups of a screen you already have.** A mockup that changes an existing screen is that screen
with only the change added: the same frame, the same sections in the same order, the same copy. The
turn starts from the screen's reference page in the pack, keeps a copy of that page in the version
(`versions/vNNN/base/`), links it from the shell's notes panel as the current screen, and compares the two
before it finishes. When the pack has no page for the screen yet, the turn reads the screen's source
files, draws the page and adds it to the pack, and its notes ask you to commit it. When a file of
that screen is one the pack already records and it has changed since the pack was sealed, the page
is not added: the turn draws the screen from its files as `reference-missing`, and its notes ask you
to run `--ground` before a later turn adds the page. When the screen cannot be found or drawn from its files, the version says so: it records `reference-missing`, the
notes name the screen, and the shell's notes panel says "Not from the current screen", so a made-up screen
is never passed off as your product.

**Phone versions.** A screen can have a phone version: a second screen drawn at 390 wide, with your
app shell as it looks at that width and the same sections and copy as the screen it belongs to. A
turn draws one for each screen it draws when you ask for a phone, mobile or responsive layout, or
when the pack records your product as responsive and you did not ask for the desktop layout alone.
The shell shows it as the screen's Phone side, framed at phone width, its page keeps that width in
any window, and the version's `manifest.json` names it under its screen as `phone`.
A screen without one simply has no phone design.

**Keeping it current.** What a mockup needs is a current page for each screen it changes.
`/maister:mockup-studio --ground` sees to that for the whole pack. It first checks each stale page:
a small, fast agent reads the page beside the change to its files since the pack was sealed and
answers whether that change could show on it. A page whose change cannot show (logic, tests,
comments, types) is taken as current again with no redraw, and the closing line names it as
re-sealed; when in doubt, the answer is that it shows. Then it draws again only the reference pages
whose change shows, updates those pages' copy in `strings/`, adds what is missing, leaves every
other page as it was, and asks nothing. When
everything is current it says so and draws nothing. A page git no longer holds the sealed content of
cannot be checked and is drawn again; `--all` skips the check.

| You run | What is drawn |
|---|---|
| `--ground` | The pages whose files changed, with their copy in `strings/`, and all your strings when their files changed |
| `--ground --screens=<names>` | Only these screens: the stale ones again, and a page for one that has none |
| `--ground --screens=<names> --all` | These screens again, stale or not |
| `--ground --all` | The whole pack |

When your design tokens or your app shell changed, the tokens and shell are drawn again first and
compared with what the pack recorded: only when they really differ, and you chose every page, is
every page drawn again, since every page shows them. The token values and the shell are compared
apart, each only when its own files changed. A pack from an earlier version may have nothing to
compare with the first time: its pages are kept, and the closing line says so. A component your
pages use (a chip, a menu, a toast) is neither: a change to it redraws the pages that use it. Adding a route is neither either, unless the same file also draws
the frame around your screens. Before any full rebuild of a pack you already have, or a frame check
that may turn into one, the command asks you once, saying why, how many pages and how many drawing
agents; you can have only what changed drawn instead, or leave the pack as it is. Pages left out
under a changed frame stay marked stale until a later `--ground`. A mockup turn never redraws a
page, for a frame change or any other.

`--yes` skips the question and takes the smaller answer: it draws the pages whose own files changed,
and when the tokens or the shell changed it marks the others stale and says how many. Those wait for
a `--ground` without `--yes`, or `--ground --all`. The check of the stale pages runs with `--yes` too. At most four
drawing agents work at once, each on several pages. `--ground` touches no task folder.

`grounding.json` records the last build under `last_build`: which pages were drawn again, why and
which changed files were behind it, which were added or dropped, how many were kept, and which were
re-sealed with no redraw.

**After a development run.** A development run never draws the pack again for its own change. When
the change leaves a reference page out of date, the closing message says so in one line, naming the
pages and the files that changed; a change to logic alone is not mentioned. Mockups draw on those
pages as they are and say so; run `/maister:mockup-studio --ground` to check and refresh them.

## Mockups inside workflows

The workflows draw their mockups with the same turn, so a mockup made on its own and one made
inside a workflow are the same kind of folder.

- **Development.** When the analysis finds the change has screens to design, the UI mockups step
  draws one version under the task's `analysis/design-context/mockups/` and the checkpoint after it
  asks whether to continue. Sending it back with a note draws the next version.
- **Product design.** The draw step draws the open directions as one version under
  `analysis/mockups/`, each direction a group of screens with a title and a line, and the shell lists
  each direction with its screens. Asking for more directions, or a comment on a screen, draws a new
  version that keeps the earlier directions in the same list. The final screens step then draws the
  chosen direction alone, so the latest version holds the final screens.
- **Quick design.** When a decision turns on layout or presentation, `/maister:quick-design` draws
  one sketch per option in a single turn, under the task's `mockups/` folder beside `decision.md`.
  It writes its decision areas as `decision-areas.json`, also beside `decision.md`, and hands the
  file to the turn, so the gallery lists each sketch under its area and option. When an
  option changes a screen, its one question set also lets you ask for mockups or skip them; when
  none does, you can still ask for them in your own words.

**Making chosen screens binding.** Hand a finished design to development with
`/maister:development --design=<task folder or decision.md>`, or name the product-design task
folder as the argument. Development imports the latest screens of a product design, or the screens
of the options a quick design chose (never the rejected ones), as binding: the implementers follow
their layout, copy, field order, labels and visible states, and record any deviation. When the
browser checks run, they also compare the built screens with the mockups.
