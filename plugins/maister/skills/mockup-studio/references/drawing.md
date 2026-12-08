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
  own.

A rule of the seed that no screen uses any more may stay: each page inlines only what it can use.
A rule changed in a way a carried screen notices is warned of at the preview, as
`stylesheet-drift`, so the change is made on purpose or put back.

A group may add rules for a component `style.css` lacks in `.draw/<group>.css`, each under a class
of its own. Publishing joins them into `style.css`, after it, in group order, so the next turn starts
from everything this one drew.

---

## The order of writing

1. **`style.css` first**, before any screen: complete the seed, or write it whole, with everything
   the screens of this turn will use. A screen drawn before its styles exist is drawn against
   guesses.
2. **The groups.** Split the screens the turn sends into groups: the screens of one decision area,
   or a page with its states and its phone version. A small turn is one group. Each group id is a
   slug, and every screen is in exactly one group.
3. **Each group's files**, under `.draw/`: each screen drawn whole as `.draw/<slug>.html`, holding
   its markup alone — the shell around the content, no `<html>`, `<head>`, `<body>` or `<style>`,
   and none of the template's ids — then the group's optional `.draw/<group>.css`, then
   `.draw/<group>.json` last, listing the group's screens in order with their keys. A phone screen
   is the entry `{slug, title, from: <desktop slug>}` and has no markup file: it takes its desktop
   screen's markup, and the `@container` rules lay it out.
4. **`.turn.json` last**, with `groups` listing the group ids in drawing order, and no `screens`.

A file is written whole with the file tool, once. A fix after the preview goes into `style.css` or
into the group's own files, never into `.turn.json`.

---

## What `finish` does with them

It reads the groups in order, each screen's markup, the group additions and `style.css`; joins the
stylesheet; gives each screen the rules its page can use, keeping a rule unless every selector of
it names a class or id the page lacks; and renders the pages, the gallery and the manifest as for
any HTML version. A preview leaves every input as it is. Publishing writes the joined stylesheet to
`style.css` and removes `.draw/` and `.turn.json`; a file under `.draw/` no group read is warned of
as `draw-file-unread` and goes with the folder.
