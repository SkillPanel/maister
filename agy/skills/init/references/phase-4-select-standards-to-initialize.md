This file is part of `<plugin root>/skills/init/SKILL.md`, moved whole by the build; a relative path in it such as `references/<x>.md` is relative to `<plugin root>/skills/init/`.

## PHASE 4: Select Standards to Initialize

The standards come in groups, one folder each. Which groups fit the project is the resolver's answer, from its group table: this phase never keeps a list of its own.

**Step 1 — Build the profile.** Build now the object Phase 5 Step 3 writes: its fields, filled by Step 3's table and evidence rules from Phase 2's analysis with Phase 3's corrections applied. A field nothing settles is left out. This is the one profile: the resolver reads it here, and Step 3 writes it as it stands.

**Step 2 — Run the resolver.** From the project root, run `node <plugin root>/skills/docs-manager/scripts/standards.mjs groups`, the plugin root two levels above this skill's base directory, written as an absolute path, with:
- each profile field the resolver takes, as its flag: `--kind`, `--ui`, `--deploy`, and `--data` as a list (`--data=""` for `[]`); a field the profile leaves out gets no flag
- `--signals` with the ids the analyzer reported found, after Phase 3's corrections; only ids of its eight signals
- `--monorepo` when the analyzer's architecture type or a correction says monorepo or umbrella
- with `--standards-from`, `--standards-dir` set to the source path Phase 1 stored

Write every list value in double quotes (`--signals="native-mobile,database"`); bash, PowerShell and cmd.exe all read that the same way. Paths follow init's convention for its other commands, which is the engine's invocation rule: a path holding a space, such as a `--standards-from` source, goes in single quotes. Read its JSON output as printed, whole — never through grep, `Select-String` or another filter, whose flags differ by shell.

- **A refusal** (exit 1): correct the input its error names and run once more.
- **An internal failure** (exit 2): ask as *Error Handling Principles* asks for a failed tool, with the cause in the question: "Retry (Recommended)" or "Continue with manual input". The latter offers the nine groups, the folders of the built-in standards (`<plugin root>/skills/docs-manager/docs/standards/`), paged as "Choose individually" pages them, with no option marked recommended.

**Step 3 — The defaults.** The defaults are the `recommended` ids. With `--standards-from`, they are the recommended ids the source holds plus its `custom` folders, as the resolver's `present` list reports them, leaving out one marked `empty`, which holds no standards to copy. A recommended group held there only through pre-change files (`via: "pre-change"`) is taken as the folder holding them.

**Step 4 — One question.** Ask once with ask_question, the groups, their reasons and their source in the question, such as: "Start with these standards? Always: global and testing. Recommended: mobile (kind: mobile; expo in package.json), data (data: sqlite; a migrations folder). They come from \<the referenced project | Maister's built-in set\> and can be edited later." Each recommended group is named with its `reasons`: a profile field as `field: value`, a signal as the evidence the analyzer gave for it. With `--standards-from`, the question also names a recommended group the source lacks, and each source folder of its own. With `--standards-from`, global and testing are stated as always given only when the source holds them; one the source lacks is named as not held there, like any recommended group, and Phase 7 names it.
- "Use them (Recommended)": takes the defaults
- "Choose individually": offers every group except global and testing, plus the source's own folders, in multi-select questions of at most four options, as one page. Split the options evenly so every question holds two to four (nine as 3, 3, 3); past four questions, a further page follows in the same turn. Each option is labelled with the group's title, and its description says why it was or was not recommended: its reasons, or, for a group in `not_recommended`, that nothing in the profile or the analysis calls for it, or the `outranked` signal precedence set aside. A source folder of its own says it comes from the referenced project. No option is marked recommended. The first question of the first page also offers "None of these", described as no group beyond global and testing, and it counts among that question's two to four. Global and testing stay in the selection as the defaults hold them.

An empty selection is an answer: every question left blank, or "None of these", means no group beyond global and testing. Take it as given and go on to Phase 5; never ask again in prose. "None of these" chosen beside a group leaves the group chosen.

A group of the project's own is the Other answer: its name joins the selection, and Phase 5 creates its folder.
A page is one form of up to four properties, one per question, each `"type": "array"` — the question tool refuses a property without its type — whose items are a choice of its options: `anyOf` entries of `const` (the folder name) and `title` (the group's title), none marked "(Recommended)", the first property's entries ending with `const` `none` and `title` "None of these" (`none` names no group); why each group was or was not recommended goes in the property's description, since the form shows titles only.

Nothing is written in this phase. Store the selection for Phase 5, and the groups the resolver recommended for Phase 7's summary.

---
