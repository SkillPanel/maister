# Product brief: the sample viewer, manifest first

## TL;DR

- What is built: a manifest that says everything a viewer needs.
- The contract only gains keys; nothing is removed.

## Key Decisions

- The delivery scope has one member.
- The feature specification is carried whole.

## Open Questions / Risks

- A reviewer sees no thumbnails until the viewer draws them → pass the brief on.
- The member carries three pieces of work → take them in order.
- The member's name follows the checkout folder → say the name at the start.

## Core

**The problem.** Today's viewer wraps one template around every screen.

## Persona cards

### The person choosing

Chooses between options from a local folder.

### The reviewer

Reads the manifest only.

### The step that takes pictures

Needs a clean picture of each screen.

## What changes, per screen and step

One file, opened from the folder with no server.

### The views of the shell

```
+----------------+------------------+
| filter...    / | v003 v  Two panes|
|   Two panes  * |  the screen      |
+----------------+------------------+
```

### What the manifest gains

| Key | On | Holds | When absent | Read by | Written by |
|---|---|---|---|---|---|
| `areas` | version | the decision areas, each with its options and their screens | one heading, "Screens" | the shell | the turn |
| `notes` | screen | one line on what the screen shows | the panel says nothing was noted | the shell | the turn |

### Taking the pictures

Each turn pictures the screens it changed.

![The shell at desktop width](shots/shell.png)

## References

- [What the manifest gains](#what-the-manifest-gains), in this page.
- [The verification report](../verification/implementation-verification.md#findings), drawn as a page.
- [The notes](notes.md), a file with no page.
- [The project site](https://example.org/viewer), on the web.
- [Write to us](mailto:team@example.org), any other scheme.
