# Drawing an HTML sketch

How an HTML sketch is drawn: one version stylesheet and a file per screen, which `finish`
assembles into the same self-contained pages a reader has always opened. The shapes and checks of
each file are in `turn-contract.md` § *The input file*; this page says what goes into them and in
which order.

---

## Why files, and not one input

A version drawn as one input file is one long stream: every screen's markup and every screen's copy
of the same styles, written in one go, so a fault late in the stream costs the whole version. Drawn
as files, the shared styles are written once, each screen is a small file of its own, and a fault
costs the screen or the group being written. `finish` puts each page back together and inlines only
the rules that page can use, so a published page reads exactly as before.

---

## What style.css holds

`versions/vNNN/style.css` is the version stylesheet, shared by every screen the turn sends. `begin`
seeds it from the version built on, when that is an HTML version: its `style.css`, else its screens'
styles merged by selector. A first turn, or one built on an ASCII or written version, starts with
none, and the turn writes it whole.

It holds, in this order:

- **the tokens** of the grounding pack as custom properties on `:root`, by their real names;
- **the shell**: the product's header, navigation and page frame, as the pack's `shell.html` draws
  them, so every screen wears the same frame;
- **the components the screens need**: lists, cards, forms, buttons, tables, empty and error states,
  each styled once under a class of its own, never once per screen;
- **the phone layout**, as `@container` rules: the page's container is a size container, so a rule
  such as `@container (max-width: 500px)` holds wherever a screen is drawn at a phone's width — its
  phone page, a frame in the shell, its 390-wide picture — and a phone screen needs no styles of its
  own. The size container also holds every `position: fixed` element to the screen's box, not the
  window, so a bar meant to stay at the bottom of the window is drawn with `position: sticky`.

A rule of the seed that no screen uses any more may stay: each page inlines only what it can use.
A carried screen takes the version stylesheet too: a rule added or changed that it can use
reaches it with nothing sent, and it is marked restyled, never changed, its picture taken again; a
rule removed that it used stays on it as it was. So a turn that changes only the shared style sends
no screen and dispatches no drawer. Every carried screen a change reaches is warned of at the
preview, as `stylesheet-drift`, so the change is kept on purpose or the rule put back. A drawer is
never told to read or copy an earlier version's `.draw/`, which publishing removes; a drawer that
changes an existing screen reads its `against` page.

A group may add rules for a component `style.css` lacks in `.draw/<group>.css`, each under a class
of its own. Publishing joins them into `style.css`, after it, in group order, so the next turn starts
from everything this one drew.

---

## The order of writing

1. **`style.css` first**, before any screen: complete the seed, or write it whole, with everything
   the screens of this turn will use. A screen drawn before its styles exist is drawn against
   guesses.
2. **The groups.** Split the screens the turn sends into groups, as *The group plan* below says.
   Each group id is a slug, and every screen is in exactly one group.
3. **Each group's files**, under `.draw/`: each screen drawn whole as `.draw/<slug>.html`, holding
   its markup alone — the shell around the content, no `<html>`, `<head>`, `<body>` or `<style>`,
   none of the template's ids, and no note on how the design behaves, which goes in `notes` — then the group's optional `.draw/<group>.css`, then
   `.draw/<group>.json` last, listing the group's screens in order with their keys. A phone screen
   is the entry `{slug, title, from: <desktop slug>}` and has no markup file: it takes its desktop
   screen's markup, and the `@container` rules lay it out. A state or an option of a screen
   drawn in the same turn or carried from `against` is the entry `{slug, title, from: <slug>,
   replace: [{region, html}, …]}` and has no markup file either: see *Derived screens*.
4. **`.turn.json` last**, with `groups` listing the group ids in drawing order, and no `screens`.

A file is written whole with the file tool, once. A fix after the preview goes into `style.css` or
into the group's own files, never into `.turn.json`.

---

## The group plan

A group is what one drawer can draw well on its own: the screens of one decision area for sketches
of options, or one page with its states and its phone version for final screens. Groups are planned
after `style.css` is written, since every drawer reads it and none writes it.

- **At most six groups.** When the turn's screens make more, the smallest neighbouring groups are
  merged, in the order they are drawn, until six are left, so each group is large enough to be
  worth an agent of its own.
- **In the main session below four sent screens, or with one group.** A dispatch costs a fresh
  agent reading the pack and the stylesheet, which a few screens do not repay. The main session
  writes the same files, in the same order.
- **One `mockup-screen-drawer` per group otherwise**, dispatched as the skill's step 4 says for
  the host: several in one message, with the model and effort `dispatch-model` prints. Each
  prompt gives, every path absolute: the version folder and the group id; the group's screens with
  their slugs, titles, notes lines, `existing` and `base` with each reference page's path, phone
  versions and any `from`; `style.css`; from the pack `tokens.md`, `shell.html`, the feature's
  strings files and the group's own reference pages; the note and the group's part of the brief or
  of the decision areas file; the `against` page of each screen the group changes; the frontend
  standards paths; the plugin root; and a `scratch:` line.
- **The turn writes `.turn.json` after the groups have returned**, with `groups` in the planned
  order, and only then previews: a drawer never writes it, and `finish` reads only the groups it
  lists.

Each drawer writes only its group's files and returns `group`, `drawn`, `derived`, `css`,
`status`, `problems` and `assumed`, whose lines go into the turn's notes as the skill's assumption
lines. Its `.draw/<group>.css` names classes of the group's own: a rule for a
selector `style.css` defines reaches every group's screens, and `finish` warns of it as
`style-override`.

---

## Derived screens

A state or an option that differs from another screen in one place (an empty list, an error
banner, a second layout of one block) is derived rather than drawn whole. The screen it is taken
from marks each part its siblings change with `data-region="<name>"`, a slug, on the element
itself. The derived entry names that screen in `from` and lists `replace: [{region, html}, …]`:
`finish` replaces the whole element that carries the attribute with `html`, in list order, and
removes it when `html` is empty. The base is a screen drawn whole in this turn or a screen carried
from `against`; a carried one needs the attribute already in its page. Mark exactly one closed
element per region, and keep the attribute in the replacement markup when a later entry or turn
may replace it again. Replacement markup is held to the same checks as a screen's markup, and a
region the base does not carry once and close is refused as `region-unknown`. Everything outside
the replaced regions stays as the base has it: a count, a filter label or a total that reads
differently in the derived state is inside a replaced region, or the base's region is drawn wide
enough to hold it, never left showing the base's value.

## Redraw and fallback

The turn waits for every group it dispatched. No drawer is ever resumed: its context is spent, and
a fresh one starts from the files.

1. **A group that comes back `failed`, or leaves a screen without its markup file or entry**, is
   dispatched once more as a fresh drawer, with the same prompt and the line "the files already
   there are kept; draw the rest". Its markup files are kept, so only what is missing is drawn.
2. **What is still missing after that** is drawn by the main session, into the same group's files.
3. **A screen that still cannot be drawn** is left out of its group file, and the turn records the
   degraded code `incomplete` with the screen named in the notes.
4. **A group that comes back `partial`**, every screen drawn, and any `problems` a drawer returns
   that the turn must know of, are named in the turn's notes, one line each: "Drawn in part:
   `<group>`: `<the problem>`", so the closing message says it.

Where no agent can be dispatched at all, the main session draws every group itself, one after
another, writing the same files in the same order. The published version is the same either way.

---

## What `finish` does with them

It reads the groups in order, each screen's markup, the group additions and `style.css`; joins the
stylesheet; gives each screen the rules its page can use, keeping a rule unless every selector of
it names a class or id the page lacks; and renders the pages, the gallery and the manifest as for
any HTML version. A preview leaves every input as it is. Publishing writes the joined stylesheet to
`style.css` and removes `.draw/` and `.turn.json`; a file under `.draw/` no group read is warned of
as `draw-file-unread` and goes with the folder.
