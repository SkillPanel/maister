---
name: maister:quick-design
description: Settles one bounded design question in the session — two to four options, a recommendation, one question set, a one-page decision record. Use when a full product design would be too heavy; sketches a mockup per option when that helps.
argument-hint: "[design question]"
---

# Quick Design

A light design pass in the session: frame the question, lay out the options, recommend one, ask
once, and write `decision.md`. No engine run, no state file, no phases.

## Rules

- **Ask only choices.** A decision area is a choice by the fact-or-choice test (the workflow
  engine's `references/in-node-questions.md`, *A fact is what no answer would change*): a point
  the code, the docs or a decision already taken settles goes under what is known, with its
  source, and never into the question set.
- **Never block on a gap.** A point you cannot settle from the question, the code or the docs
  becomes an "unknown, to check" line in the decision. Do not stop to ask about it.
- **Say when it's too small.** When the question needs research first (evidence you cannot read
  from the codebase or the docs) or has more than three independent decision areas, recommend
  `/maister:product-design`, which will propose the scope (or `/maister:research` when the gap is
  evidence), say why in two or three lines, and stop without writing anything. Never guess past it.
- **Keep it light.** No research phase, no personas, no HTML companions, no gates beyond the one
  decision step.
- **Files go straight to their place.** Every file this skill writes is written with the file
  tool at its path in the task directory. A throwaway file — a probe, a draft, a copy — goes in the
  directory `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs scratch-dir
  --for=quick-design` makes and prints, under the project's `.maister/scratch/`, which git
  ignores; never the system temp directory or a literal `/tmp` path, which can stop the run for a
  permission prompt when the file is read back.

## Usage

```bash
/maister:quick-design "How should the decision card show a revised answer?"
/maister:quick-design "How many questions should one outcome step ask?"
```

## Workflow

### 1. Get the question

Use the argument. If none, take it from the recent conversation. Only when nothing there is
inferable, ask in plain text — "What design question should we settle?" — and wait for the answer:
with nothing to pick from it is not a question-tool call, which takes two options or more on
Claude Code.

### 2. Frame

Write the frame in the session, a few lines each:

- **The question**, in one sentence.
- **What is known**: the code, docs and behaviour it touches, read rather than assumed.
- **The constraints**: decisions already taken that it must respect, and the project standards it
  must follow. Read `.maister/docs/INDEX.md` only if it is not already in your context — the
  project's instructions usually import it. Then read the standard files it points to that bear on
  the question; INDEX.md alone is not enough. When it does not exist, note "No Maister standards
  found. Consider running `/maister:init`."
- **The decision areas**: the independent choices inside the question, at most three. More than
  three is the size check above.
- **Mockups: yes or no, and why.** Mockups are made when the decision turns on how something looks
  or is laid out: placing, grouping or showing information on a screen, comparing layouts, a new
  screen or card. A decision about behaviour, data, policy or wording only gets none. Write the
  choice with its reason, e.g. "Mockups: yes — the options differ in card layout".

### 3. Options

Per decision area, two to four concrete options. Each says what changes, its pros, its cons and a
rough cost (small, medium or large, with what drives it). Options are real alternatives a person
could pick, never a strawman beside the favourite.

**When mockups are on**, run the `maister:mockup-studio` skill through the Skill tool once, for
one sketch turn in this session — never through the workflow, and with no run context: one small
screen per option, so the options can be compared side by side in one gallery — not a design pass.
Pass `task_path` the task directory (step 6), `output_subdir: mockups`, `fidelity: sketch`,
`emit_index_rows: false`, `format` from `.maister/config.yml`'s `mockup_format` (default `html`; `mockup_format` takes `html` or `ascii`, any other value is `html`, and quick design passes the replaced value to the turn's `notes`),
`scope` the options' slugs, `areas` the decision areas file below as an absolute path, and as
`brief` the options and what each one changes on screen. When an
option changes a screen the product already has, pass `existing` too, as the mockup-studio skill's
*Turn inputs* says: that screen's name with the options that change it, so each is drawn from the
current screen. No
`record`: quick-design keeps no run record. Each option is one screen, its slug
`<area id>-<option id>`, the two ids as the decision areas file gives them, so the gallery lists it
under its area and option, and its title the option's name, with the area added when two areas share
an option name. The turn grounds itself as the mockup-studio skill's step 2 says: when the
project has no grounding pack yet, the turn builds one and uses it, however small the sketch and
however little UI the project has; `grounding-unavailable` is only for a build that was tried and
failed. When the turn built a pack, the close repeats its note to commit it. The turn returns the
version, its screens and its `gallery`, and for an HTML version the pictures line its
`capture --check` printed: the turn has not ended before that check, the sketches are shown only
after it, and the line goes into the close as printed, with no other reason for a missing picture.
The sketches reach the person through the decision step's options, each naming its own (step 5).

**The decision areas file.** The gallery groups the sketches by decision area from a file, so two
files are written in the task directory before the turn. First `decision.md` as far as it can be
written: its **Context** and **Options considered** (step 6). Then `decision-areas.json`, in the
shape `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference
--at='skills/workflow-engine/references/decision-areas.md § The shape'` prints, holding the areas
and options of `decision.md` in its order:

- **`source`** is `decision.md` and the SHA-256 of its bytes as written, computed with Node and
  never by reading and re-encoding the file:
  `node -e "process.stdout.write(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(process.argv[1])).digest('hex'))" <path of decision.md>`.
- **The ids** are names in kebab case: an area's at most 19 characters, an option's unique in its
  area. `question` is what the area decides and `why` what turns on it, from the frame; an option's
  `description` is what changes and its rough cost, and `key_pro` and `key_con` its main pro and con.
- **`recommendation`** is step 4's, and `null` while step 4 has not made it.
- **Left out:** `depends_on`, `visual`, `screen` and `addressee`. The areas are independent, and
  an existing screen goes to the turn as `existing`. Nothing in the file says which option was
  chosen: `decision.md` does.

### 4. Recommendation

One recommended option per area, with the reason it wins against the runner-up in a line or two.

### 5. The decision step

One `AskUserQuestion` call holds the whole decision: one question per decision area, plus one
question for the mockups.

- **Each area question** names the area and what it decides. Its options are that area's options,
  the recommended one first, carrying the recommendation's reason in its description; every other
  option's description carries its main pro and con and its cost.
- **The mockup question** offers the override. When mockups were skipped: "Decide without
  mockups" (recommended) and "Show me mockups first". When they were made: "Keep the mockups"
  (recommended) and "Skip the mockups". The frame's reason goes in the recommended option's
  description.
- **When sketches were made, each option names its sketch.** Its description ends with the path
  of that option's screen from the project root, so the person can open it before choosing:
  `.maister/tasks/design/<YYYY-MM-DD-name>/mockups/<slug>.html` for HTML, or
  `.maister/tasks/design/<YYYY-MM-DD-name>/mockups/ascii-mockups.md#<slug>` for ASCII. The path
  comes last and is never shortened or dropped: within the description's 300 characters, the
  pro, con and cost before it give way, in whole sentences. The first area question's text ends
  with `Sketches side by side: <path>`, once — the `gallery` the turn returned, from the project
  root, or the ASCII file. Nothing about the sketches rests on a message written before the call:
  it is not always drawn before the question.
<!-- rich-picker -->
  The recommended option's label ends with "(Recommended)". Each question's header is the area in
  a word or two, at most 12 characters; the mockup question's is "Mockups". Three areas and the
  mockup question are four questions, the most one call holds. No option carries a preview: a
  sketch stays in its file, which its option names, and "Show me mockups first" is the way to
  see sketches not made yet before answering.
  An area with sketches offers at most three option rows, the recommended one first, and "Show me other options" as its last row, four rows at most. An area without sketches offers all its options as rows, as before. Options past the three rows are named in the question text by the not-listed line, `Also offered, not listed: <option titles>; name one to choose it.`, and a typed option name chooses one. The question text of each area with sketches ends with the two lines, after its own text: "Any option can be made clickable: name it with the word clickable." and "Words that name a screen go to the next drawing as a comment on it."
  A typed answer (the free-text choice the picker adds) is the decision for that area, unless it is a clickable request or a comment, which the paragraphs after this step take.
<!-- /rich-picker -->
<!-- copilot
  The call is one form with one property per question, each `"type": "string"` — the question tool refuses a
  property without its type — and a choice of its options: `oneOf` entries of `const` (the option's id) and `title` (its label, the recommended one's ending
  "(Recommended)"), never a bare `enum` of ids — with the recommended option as its default, and
  each option's description and the recommendation's reason as lines of the property's
  description, since the form shows labels only; the form shows each property on a tab of its own.
  An area with sketches takes at most three option rows, as `oneOf` entries, the recommended one first, and "Show me other options" as its last oneOf entry (its `const` `show-more`); an area without sketches takes all its options, as before. The options past the three go in the property's description with the not-listed line, `Also offered, not listed: <option titles>; name one to choose it.`, which a typed choice through the form's Other answers. The property's description ends with the two lines, one to a line: "Any option can be made clickable: name it with the word clickable." and "Words that name a screen go to the next drawing as a comment on it."
-->
<!-- codex
  A call takes three questions at most, and a question three options of its own. Each question's id is
  the area's id and its header the area in a word or two, at most 12 characters; the mockup
  question's are `mockups` and "Mockups". The recommended option's label ends with "(Recommended)".
  One or two areas and the mockup question are one call. Three areas and the mockup question are
  four questions, so two calls: the three area questions first, then the mockup question alone.
  When an answer in the first call asks for another drawing (other options, a clickable option or a
  comment), draw it and ask the set again before the mockup question.
  An area with sketches lists two options, the recommended one first, and "Show me other options"
  as its last row, three rows at most. An area without sketches lists at most three options, the
  recommended one first. The options past those are named in the question text by the not-listed
  line, `Also offered, not listed: <option titles>; name one to choose it.` The question text of
  each area with sketches ends with the two lines, after its own text: "Any option can be made
  clickable: name it with the word clickable." and "Words that name a screen go to the next drawing
  as a comment on it." The person types an option's name or such words in the note of None of the
  above, which the host adds itself; the note is the decision for that area, unless it is a
  clickable request or a comment, which the paragraphs after this step take.
-->
<!-- agy
  The call is one form with one property per question, each `"type": "string"` — the question tool refuses a
  property without its type — and a choice of its options: `oneOf` entries of `const` (the option's id) and `title` (its label, the recommended one's ending
  "(Recommended)"), never a bare `enum` of ids — with the recommended option as its default, and
  each option's description and the recommendation's reason as lines of the property's
  description, since the form shows labels only; the form shows each property on a tab of its own.
  An area with sketches takes at most three option rows, as `oneOf` entries, the recommended one first, and "Show me other options" as its last oneOf entry (its `const` `show-more`); an area without sketches takes all its options, as before. The options past the three go in the property's description with the not-listed line, `Also offered, not listed: <option titles>; name one to choose it.`, which a typed choice through the form's Other answers. The property's description ends with the two lines, one to a line: "Any option can be made clickable: name it with the word clickable." and "Words that name a screen go to the next drawing as a comment on it."
-->
<!-- opencode
  The call is one form with one property per question, each `"type": "string"` — the question tool refuses a
  property without its type — and a choice of its options: `oneOf` entries of `const` (the option's id) and `title` (its label, the recommended one's ending
  "(Recommended)"), never a bare `enum` of ids — with the recommended option as its default, and
  each option's description and the recommendation's reason as lines of the property's
  description, since the form shows labels only; the form shows each property on a tab of its own.
  An area with sketches takes at most three option rows, as `oneOf` entries, the recommended one first, and "Show me other options" as its last oneOf entry (its `const` `show-more`); an area without sketches takes all its options, as before. The options past the three go in the property's description with the not-listed line, `Also offered, not listed: <option titles>; name one to choose it.`, which a typed choice through the form's Other answers. The property's description ends with the two lines, one to a line: "Any option can be made clickable: name it with the word clickable." and "Words that name a screen go to the next drawing as a comment on it."
-->
<!-- omp
  The call is one HTML `<form>`, the `ask` tool's `html`: one `<fieldset>` a question, its `<legend>` the header (the area in a word or two; the mockup question's "Mockups"), its question and the recommendation's reason as paragraphs, and every option one `<label>` wrapping a radio named by the question's id (the area's id; `mockups` for the mockup question), the option's id its value, its label and description its words, the recommended one's label ending "(Recommended)", each radio `required` and nothing checked — omp submits a form's current values when nobody answers in time. The form takes any number of questions, so every area and the mockup question are one call.
  An area with sketches takes at most three option rows, the recommended one first, and "Show me other options" as its last radio (its value `show-more`); an area without sketches takes all its options, as before. The options past the three are named in the fieldset's text with the not-listed line, `Also offered, not listed: <option titles>; name one to choose it.`, which a typed answer through the form's own Other answers. The fieldset's text ends with the two lines, one to a line: "Any option can be made clickable: name it with the word clickable." and "Words that name a screen go to the next drawing as a comment on it."
-->

**"Show me other options"** runs one more sketch turn for that area: run the `maister:mockup-studio` skill through the Skill tool, once, with the inputs of step 3, `against` the version the last sketch turn wrote, `scope` the slugs of the new options, `areas` the decision areas file, and `brief` the new options and what each changes on screen. The round draws two or three options the earlier ones do not cover, each one screen with its slug `<area id>-<option id>`. Then the round rewrites `decision.md` (Options considered, with the new options) and `decision-areas.json`, as step 6 writes them, and asks the same question set again, its recommendation as step 4 gives it, with "Show me other options" still in the last row. No run record is kept.

**A typed clickable request.** When the person types the word clickable with an option's name, that option is made clickable: run the `maister:mockup-studio` skill through the Skill tool once more, a prototype turn with `fidelity: prototype`, `clickable: <area id>/<option id>`, `against` the version that holds the option, `format: html`, and the step 3 inputs for `task_path`, `output_subdir`, `emit_index_rows`, `areas` and `brief`. The turn's version holds that option's prototype, `mockups/versions/<version>/prototype.html`, linked from that option alone; the sketches stay as they are. The same question set is asked again.

**A typed comment.** Words that name a screen, with no option's name to make clickable, are a comment: they are the note of the next sketch turn, run for that area as the round above is, and the same question set is asked again. A comment carries no decision.


**"Show me mockups first"** makes the sketches as in step 3, its two files first, and asks the area
questions once more, each option naming its sketch as above, with the answers just given marked
recommended. **"Skip the mockups"** keeps
the decision and leaves the sketches out of it; the files stay in the task directory.

### 6. Output

Write `decision.md` under `.maister/tasks/design/<YYYY-MM-DD-name>/` with the file tool, straight
to that path — never through a shell heredoc, a temp file or a copy — the name a few words from
the question in kebab case and the date today's. About a page, in ADR style:

- **Context**: the question, what is known and the constraints, from the frame.
- **Options considered**: per area, each option in a line or two with its pros, cons and cost.
- **Decision**: per area, the option chosen and the reason, saying when it differs from the
  recommendation. Then the mockup line from the frame, with any override.
- **Consequences**: what follows from the decision, good and bad.
- **Unknown, to check**: each gap the design could not settle, with how to settle it.
- **Proposed issues or slices**: a short list of the pieces of work the decision implies, each a
  line that could become an issue.

**When the sketches began `decision.md`**, this step writes it whole, with the same areas and
options, and then writes `decision-areas.json` again, whole, from the finished document: each
area's `recommendation` filled and `source` stamped again, since the stamp of the earlier bytes no
longer matches. "Skip the mockups" changes none of this: the file stays with the sketches. A
decision made without sketches has no areas file.

The mockups sit beside it under `mockups/` when they were made and kept. `decision.md` links the
gallery the turn returned for HTML, or `mockups/ascii-mockups.md` for ASCII — never a version
folder by name — and names each option's screen by the slug the turn returned, linking its flat
page `mockups/<slug>.html` for HTML.
Close with the path of `decision.md` and the decision in one line per area.
