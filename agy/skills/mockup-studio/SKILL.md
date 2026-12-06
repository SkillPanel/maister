---
name: mockup-studio
description: Draws one new version of a set of UI mockups per call — a turn — under a folder it is given, as HTML pages with a gallery, as terminal ASCII or as a written scope, bound to the project's design language through its grounding pack. Never asks a question, under any driver; run it again with the same folder for the next version, and every earlier version stays. Reachable as the `mockup-studio` workflow, from a workflow node (development's and product-design's mockup steps) or another skill (quick-design's sketches), and from the terminal with `--turn`, `--ground`, `--capture`, `--shell` and `--view`.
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
another round runs another turn; a caller's own gate is where a person approves or revises.

The bookkeeping is code. The model writes one input file per turn, `vNNN/.turn.json` (and, for a
prototype, `vNNN/prototype.html`); the scripts allocate the version, render the pages and the
gallery, write every manifest and index, refresh the flat view, and write the shell that lists every version with its data. Every shape a script writes is
in `<plugin root>/skills/mockup-studio/references/turn-contract.md` § *Layout*, § *The input file*, § *The written scope* and § *The files a turn writes*.

The skill runs in the main agent: it dispatches the ASCII agent and, to rebuild a stale grounding
pack, the pack builder, and its look pass drives whatever browser tool the session has. So does `finish`, which opens the gallery (step 6): no subagent runs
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
| `against` | The `vNNN` to build on. Absent: the latest, or none on a first turn |
| `scope` | Comma-separated slugs to change or add; the rest carry over. Absent: decided from the note. Ignored for a written turn, which has no screens |
| `fidelity` | `sketch` or `prototype`. Absent: the fidelity of the version the turn builds on, which `begin` prints as `against_fidelity`; `sketch` on a first turn |
| `format` | `html`, `ascii` or `scope` (a written scope); *Format and fidelity* below |
| `brief` | Context for the screens — never pasted ticket text |
| `existing` | The screens the product already has that this turn changes: each by the name the product shows for it, with a source file when the caller knows one and the turn's screens that change it. A minimum, never the whole list: the turn adds every other existing screen its pages draw (step 1) |
| `grounding` | The pack directory, relative to the project root. Default `.maister/docs/design-context` |
| `areas` | A decision areas file (`<plugin root>/skills/workflow-engine/references/decision-areas.md`). A relative `areas` is read from the project root; a caller's relative `decision_areas`, which is read as `areas` when `areas` is absent, from the task path. Absent: the screens are listed ungrouped. The turn groups the screens it draws under the file's areas and options (step 4) |
| `context` | A folder of source material for the screens; a relative path is read from the project root. It is read as context, images and PDFs included, and never changed. A folder that is not there is skipped, and the notes say "The context folder `<path>` was not found, so the turn read no source material from it." That is not degradation and adds no degraded code |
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

| Typed | What runs |
|---|---|
| `/maister:mockup-studio --turn "<note>"`, no target | Hands off to the workflow engine: read `<plugin root>/skills/workflow-engine/SKILL.md` and follow it (the skill `maister:workflow-engine`), naming the workflow `builtin:mockup-studio`, with `note` and the flags below as its inputs (`--subdir` is `output_subdir`). The run gets its own task folder under `.maister/tasks/mockup-studio/`, and its node runs this skill in node mode. Relay the engine's start banner |
| `--turn "<note>" --task=<dir>`, `<dir>` a `mockup-studio` record folder (under `.maister/tasks/mockup-studio/`) | **A recorded turn N+1**: hands off to the workflow engine as the first row does, with `task_path` set to `<dir>`, `output_subdir` to `--subdir` or `analysis/mockups`, the new `note`, `against` set to `--against` when given, else to `latest` in `<dir>/<output_subdir>/versions/index.json` (left out when there is no index yet), and `fidelity` set to `--fidelity` when given, else to the `fidelity` the manifest of that version records (left out when there is no version yet), since a run started with none is given the definition's `sketch`. The run writes its own record folder, state values and `turn-result.json`, exactly as a driver's turn N+1 (*Turn N+1, and the record folder*) |
| `--turn "<note>" --task=<dir>`, `<dir>` any other workflow's task directory (development, product-design, quick-design's `design/`) | An inline turn on `<dir>/<--subdir, or analysis/mockups>/`, whether or not a version exists there (none means `v001`), with `fidelity` passed only when `--fidelity` is given. No run state, no dashboard, no `turn-result.json`, no INDEX rows: the turn belongs to that workflow's own record |
| `--turn "<note>"` from inside a task directory whose `<subdir>/versions/index.json` exists | The same as `--task=<that directory>`: a recorded turn N+1 for a `mockup-studio` record folder, an inline turn for any other |
| `/maister:mockup-studio "<text>"` | Read as `--turn "<text>"` |
| `/maister:mockup-studio --ground` | Rebuilds the grounding pack from scratch, whatever its status: it clears the pack's generated files, harvests every value again from the sources and writes each file new, never by editing the old pack's files (`references/grounding-pack.md` § *Building afresh*), and touches no task folder. The build runs in a fresh agent: dispatch the `maister:grounding-pack-builder` agent through `invoke_subagent`, with the model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:grounding-pack-builder --host=agy` prints, and a prompt that carries only the absolute pack path (`<project root>/<grounding>`), the project root and the plugin root — nothing this session saw of the old pack. This session neither reads nor writes the pack's files itself. From the agent's result it closes with the digest, what was recorded, and the commit note; when the agent reports a failure, the close says the pack may be left cleared or partly built, and is restored from version control or by running `--ground` again. A workflow step that runs it (development's finalization) takes that close as its result and handles the commit itself |
| `/maister:mockup-studio --capture` | Runs the pictures step (step 7) for one published HTML version, with flags `--task=<dir>`, `--subdir=<rel>`, `--version=<vNNN>` (default: the latest), `--screens=<slug>,<slug>` and `--retake` (with `--screens`, to take the named pictures again whether or not their files are there): the plan call, each picture taken with the session's browser tool, the check call, then the pictures lines of the closing words as its close. It changes no page and no manifest |
| `/maister:mockup-studio --shell` | Runs the `shell` verb, `turn.mjs shell --task-path=<dir> --subdir=<rel>`, on a folder a turn has published into, with flags `--task=<dir>` and `--subdir=<rel>`: it writes the folder's `viewer-data.js` and `index.html` and no other file, which gives a folder of older versions its shell. The close is "Wrote the shell for `<folder>`: open `<folder>/<subdir>/index.html`." |
| `/maister:mockup-studio --view` | Starts the local server for the folder, or reuses the one running for it (`references/visual-companion.md`), with flags `--task=<dir>`, `--subdir=<rel>` and `--stop`, and closes with its address; with `--stop`, ends it. The close is "The mockups of `<folder>` are served at `<url>`. The server ends by itself when idle; stop it with `/maister:mockup-studio --view --stop --task=<folder>`." When the folder holds no `index.html` it adds "This folder has no shell yet, so the address opens its latest version; run `/maister:mockup-studio --shell --task=<folder>` to add it." The close of `--view --stop` is "Stopped the local server for `<folder>`." or "No local server was running for `<folder>`." `--view` writes nothing but the server's own pid file |

The flags of `--turn` are `--format` (`html`, `ascii` or `scope`), `--fidelity`, `--scope`, `--against`, `--context` (a folder of source material, the `context` input), `--subdir` and `--task`. Any other
flag is named as not taken, in one line, and the turn runs without it. Each other entry takes the flags in its row and names any other flag as not taken. A call with no note and no `--ground`, `--capture`, `--shell` or `--view` draws nothing: say a note is needed and show the command.

`--task` may be left out of `--capture`, `--shell` and `--view` inside a task directory whose `<subdir>/versions/index.json` exists, as for `--turn`; otherwise the entry says a folder is needed and shows the command. `--turn` (or bare text), `--ground`, `--capture`, `--shell` and `--view` are one entry each: a call that carries two says so in one line and runs nothing. A refusal from the local server (`root-missing`, `ports-busy`, `folder-unwritable`) or from a verb is the close, in the refusal's own words.

**The closing message** of a terminal turn opens with the version and what it holds: how many
screens, and which changed, by their titles (the changed sections, for a written scope). Then come
the notes, and only then the page to open, by its path from the project root:
`versions/vNNN/index.html` under the folder (for ASCII, `ascii-mockups.md`; for a written scope made
without Node, `scope.md`). The folder is never what the message opens with: the workflow engine's
`references/node-summaries.md` § *In the reader's words* holds the rule. It ends with the exact next
command, `/maister:mockup-studio --turn "<note>" --task=<folder>`, with `<folder>` the task folder
relative to the project root and `--subdir=<output_subdir>` added when it is not
`analysis/mockups` — because a bare second `--turn` from the project root starts a new run at
`v001`. When `<folder>` is a `mockup-studio` record folder, that command records the next turn
as a run of its own. A workflow run ends the same way, from its node's prose.

A close names the grounding pack as uncommitted only when `git status --porcelain -- <grounding>`,
run from the project root in this turn, lists a path under it. An earlier turn's note to commit the
pack is never repeated without that check: the person may have committed it since.

### Folder rules

- A first terminal turn's folder is the engine's `.maister/tasks/mockup-studio/<YYYY-MM-DD-slug>/`,
  the slug from the note.
- The legacy `.maister/tasks/mockups/` is a folder run readers skip. Nothing new is written there.
- The skill writes nothing outside the target folder, the INDEX file (`emit_index_rows`), the
  grounding pack (when a turn builds it, rebuilds it or adds a reference to it, or `--ground`) and, in node mode with `record` set,
  `turn-result.json` in the run folder. A browser tool's snapshots, logs and look-only
  screenshots from the look pass go to the scratch directory `scratch-dir` makes, which git
  ignores, never elsewhere in the project.

### Turn N+1, and the record folder

- A `mockup-studio` run's record folder is `.maister/tasks/mockup-studio/<YYYY-MM-DD-slug>/`. It
  always holds `orchestrator-state.yml` and `turn-result.json`.
- With `task_path` given, the turn writes under `<task_path>/<output_subdir>/` only, which is not
  the record folder. With `task_path` absent, the target is `<record folder>/<output_subdir>/`.
- **Turn N+1** is a fresh `mockup-studio` run with the same `task_path` and `output_subdir`, the new
  `note`, and `against` set to the previous run's `values.version`, or to `latest` in
  `versions/index.json`. Its `fidelity` is the one the new turn names, else the previous run's
  `values.fidelity`: the definition's `sketch` is a first turn's default, and a next turn started
  with none would otherwise draw a sketch over a prototype. There is no reopen verb.
- **One record folder per turn.** Turn N+1's run gets a record folder of its own, holding its
  `orchestrator-state.yml` and `turn-result.json` and no versions; its `task_path` names the
  folder the versions live in — turn 1's record folder, when turn 1 had no `task_path`. Its
  closing command names that same folder, so every later turn stays on one version list.
- One folder therefore holds one version list however many runs wrote it, and each run's
  `values.version` and `values.against` bind that run to its version without reading the index.
  A reader lists every turn on a folder from the record folders under
  `.maister/tasks/mockup-studio/`: those whose recorded `task_path` input is that folder, plus the
  folder itself when it is a record folder with no `task_path`, ordered by `values.version`.

---

## Running the scripts

The scripts are `<plugin root>/skills/mockup-studio/scripts/turn.mjs` (`begin`, `finish`,
`ground-status`, `ground-clear`, `ground-seal`, `ground-add`, `capture`, `shell`), `<plugin root>/skills/mockup-studio/scripts/frames.mjs` (`export`)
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
| `turn-contract.md` | Steps 3–4; the no-Node path; a refusal | *The input file*, *The written scope*; *Layout*, *The files a turn writes*; *Refusals* § the code | The folder layout, `.turn.json`, the written scope's grammar and check, every file's keys, one refusal table with recoveries |
| `grounding-pack.md` | Step 2 | *The per-turn read*; on `missing`, *What the pack holds*, *What to harvest*, *Building afresh* and *Sealing*; for an existing screen with no reference, *What to harvest* and *Adding one reference* | What the pack holds, how it is built and sealed, how one reference is added, the per-turn read |
| `prototype-page.md` | Step 4, prototype fidelity | *What the page is*, *The two scripts*, *How the stills are made* | The prototype page contract and how its scenes become screens |
| `visual-companion.md` | Step 5 or 7, when `file://` is not available; `--view` | *Starting and stopping*; *A viewer left behind* on a refusal | The read-only local server: who starts it, start, stop, reuse |
