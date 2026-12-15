---
name: mockup-studio
description: Draws one new version of a set of UI mockups per call — a turn — under a folder it is given, as HTML with a gallery, as terminal ASCII or as a written scope, bound to the project's design language. Asks nothing, under any driver; run it again with the same folder for the next version.
user-invocable: true
---

**Dispatch on this host.** An agent is one `invoke_subagent` call:
- `TypeName`: the agent's name without the `maister:` prefix (`Explore` is the CLI's built-in `research`);
- `Role`: a few words naming the job;
- `Model`: the model the `dispatch-model` line printed for it, left off when printed `omit` (the call takes no effort);
- `Prompt`: its first line is `Maister plugin root: <the plugin root's absolute path>`, then the prompt.

The call returns at once; the agent's result comes back as its message. End your turn and wait for it, for every agent you started, before any step that reads what it writes. A notice that an agent went idle is not its result: ask it for its result with `send_message` and wait again.

An agent named here is always dispatched, never its work done in the session.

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

The skill runs in the main agent: it dispatches the ASCII agent and, to refresh a stale grounding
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
line that `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at="skills/orchestrator-framework/references/browser-tools.md § When there is none"` prints, with the step named as "the mockup look pass", and the hint that the turn opens
`versions/vNNN/index.html` in the default browser for a person at the terminal, and otherwise to
open it by hand or to run again with `--format ascii`.

---

## The turn

This section is in its own file because this host loads at most 24,000 bytes of a skill: read `<plugin root>/skills/mockup-studio/references/the-turn.md` now and follow it as this section, then go on below.

## Terminal entries

This section is in its own file because this host loads at most 24,000 bytes of a skill: read `<plugin root>/skills/mockup-studio/references/terminal-entries.md` now and follow it as this section, then go on below.

## Running the scripts

The scripts are `<plugin root>/skills/mockup-studio/scripts/turn.mjs` (`begin`, `finish`,
`ground-status`, `ground-clear`, `ground-frame`, `ground-seal`, `ground-add`, `capture`, `shell`), `<plugin root>/skills/mockup-studio/scripts/frames.mjs` (`export`)
and `<plugin root>/skills/mockup-studio/server/index.mjs` (`start`, `stop`). The plugin root is
this plugin's own directory — the directory holding `plugin.json` at its root, two levels above the base directory the loader shows for this skill. Run each script by that absolute path, never
through an environment variable a host may leave unset; a path holding a space goes in single
quotes.

Each prints one JSON object. Exit 0 is success; exit 1 is a refusal, `{ok: false, code, message}`,
whose message says what happened, what landed and what to do; exit 2 is a usage error. The scripts
return codes only: every sentence a person reads in the notes is written by this skill.

---

## Local references

Print a section of these with `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference --at="skills/mockup-studio/references/<file> § <section>"` from the project root, one `--at` per section, several in one call; never open them with the read tool, since they sit outside the project and a host may stop the run to ask before that read. Only the no-Node path, which has no such command, reads them by path.

| File | When to print | The sections | Purpose |
|---|---|---|---|
| `drawing.md` | Step 4, an HTML sketch | *What style.css holds*, *The order of writing* | The version stylesheet and the files of an HTML sketch, and the order they are written in |
| `turn-contract.md` | Steps 3–4; the no-Node path; a refusal | *The input file*, *The written scope*; *Layout*, *The files a turn writes*; *Refusals* § the code | The folder layout, `.turn.json`, the written scope's grammar and check, every file's keys, one refusal table with recoveries |
| `grounding-pack.md` | Step 2; `--ground` | *The per-turn read*; on `missing`, *What the pack holds*, *What to harvest*, *Building afresh* and *Sealing*; for a pack stale for the turn's screens and for `--ground`, *Refreshing the pack*; for an existing screen with no reference, *What to harvest* and *Adding one reference* | What the pack holds, how it is built and sealed, how one reference is added, the per-turn read |
| `prototype-page.md` | Step 4, prototype fidelity | *What the page is*, *The two scripts*, *How the stills are made* | The prototype page contract and how its scenes become screens |
| `visual-companion.md` | Step 5 or 7, when `file://` is not available; `--view` | *Starting and stopping*; *A viewer left behind* on a refusal | The read-only local server: who starts it, start, stop, reuse |
