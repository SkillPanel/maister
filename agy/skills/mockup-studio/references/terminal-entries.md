This file is part of `<plugin root>/skills/mockup-studio/SKILL.md`, moved whole by the build; a relative path in it such as `references/<x>.md` is relative to `<plugin root>/skills/mockup-studio/`.

## Terminal entries

| Typed | What runs |
|---|---|
| `/maister:mockup-studio --turn "<note>"`, no target | Hands off to the workflow engine: read `<plugin root>/skills/workflow-engine/SKILL.md` and follow it (the skill `maister:workflow-engine`), naming the workflow `builtin:mockup-studio`, with `note` and the flags below as its inputs (`--subdir` is `output_subdir`). The run gets its own task folder under `.maister/tasks/mockup-studio/`, and its node runs this skill in node mode. Relay the engine's start banner |
| `--turn "<note>" --task=<dir>`, `<dir>` a `mockup-studio` record folder (under `.maister/tasks/mockup-studio/`) | **A recorded turn N+1**: hands off to the workflow engine as the first row does, with `task_path` set to `<dir>`, `output_subdir` to `--subdir` or `analysis/mockups`, the new `note`, `against` set to `--against` when given, else to `latest` in `<dir>/<output_subdir>/versions/index.json` (left out when there is no index yet), and `fidelity` set to `--fidelity` when given, else to the `fidelity` the manifest of that version records (left out when there is no version yet), since a run started with none is given the definition's `sketch`. The run writes its own record folder, state values and `turn-result.json`, exactly as a driver's turn N+1 (*Turn N+1, and the record folder*) |
| `--turn "<note>" --task=<dir>`, `<dir>` any other workflow's task directory (development, product-design, quick-design's `design/`) | An inline turn on `<dir>/<--subdir, or analysis/mockups>/`, whether or not a version exists there (none means `v001`), with `fidelity` passed only when `--fidelity` is given. No run state, no dashboard, no `turn-result.json`, no INDEX rows: the turn belongs to that workflow's own record |
| `--turn "<note>"` from inside a task directory whose `<subdir>/versions/index.json` exists | The same as `--task=<that directory>`: a recorded turn N+1 for a `mockup-studio` record folder, an inline turn for any other |
| `/maister:mockup-studio "<text>"` | Read as `--turn "<text>"` |
| `/maister:mockup-studio --ground` | Makes sure the grounding pack has current references: it draws again only the pages whose sources changed, adds the ones that are missing, and leaves every fresh page as it was sealed; nothing to draw is its whole close. It redraws the whole pack only with `--all`, or when the tokens or the shell changed, the frame drawn again differs from the sealed one and the person chose every page, and names the pages and agents before it starts. Flags: `--screens=<names>`, these references only; `--all`, everything, or with `--screens` those pages even when fresh; `--yes`, never ask, and draw only the pages whose own files changed: when the tokens or the shell changed, the other pages are marked stale and the close counts them. Follow `references/grounding-pack.md` § *The ground entry*, which holds the one question. Before it plans, it checks the stale pages: `turn.mjs ground-diff` writes the change of each one's sources, fresh agents answer whether that change could show on the page — dispatch the `maister:grounding-change-checker` agent through `invoke_subagent`, one per group `ground-diff` prints and at most four at once, with the model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:grounding-change-checker --host=agy` prints, in the foreground — and `turn.mjs ground-reseal` takes the pages whose change does not show as current again, with no redraw; `--all` skips the check, and a session that cannot dispatch an agent skips it too. The drawing runs in fresh agents, at most four at once: dispatch the `maister:grounding-pack-builder` agent through `invoke_subagent`, with the model and effort `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister:grounding-pack-builder --host=agy` prints, in the foreground as step 4 dispatches a drawer, and a prompt that carries only the inputs that agent names — nothing this session saw of the old pack. This session neither reads nor writes the pack's files itself, and touches no task folder. A workflow step or a driver that runs it passes `--yes`, takes the close as its result and handles the commit itself |
| `/maister:mockup-studio --capture` | Runs the pictures step (step 7) for one published HTML version, with flags `--task=<dir>`, `--subdir=<rel>`, `--version=<vNNN>` (default: the latest), `--screens=<slug>,<slug>` and `--retake` (with `--screens`, to take the named pictures again whether or not their files are there): the plan call, each picture taken with the session's browser tool, the check call, then the pictures lines of the closing words as its close. It changes no page and no manifest |
| `/maister:mockup-studio --shell` | Runs the `shell` verb, `turn.mjs shell --task-path=<dir> --subdir=<rel>`, on a folder a turn has published into, with flags `--task=<dir>` and `--subdir=<rel>`: it writes the folder's `viewer-data.js` and `index.html` and no other file, which gives a folder of older versions its shell. The close is "Wrote the shell for `<folder>`: open `<folder>/<subdir>/index.html`." |
| `/maister:mockup-studio --view` | Starts the local server for the folder, or reuses the one running for it (`references/visual-companion.md`), with flags `--task=<dir>`, `--subdir=<rel>` and `--stop`, and closes with its address; with `--stop`, ends it. The close is "The mockups of `<folder>` are served at `<url>`. The server ends by itself when idle; stop it with `/maister:mockup-studio --view --stop --task=<folder>`." When the folder holds no `index.html` it adds "This folder has no shell yet, so the address opens its latest version; run `/maister:mockup-studio --shell --task=<folder>` to add it." The close of `--view --stop` is "Stopped the local server for `<folder>`." or "No local server was running for `<folder>`." `--view` writes nothing but the server's own pid file |

The flags of `--turn` are `--format` (`html`, `ascii` or `scope`), `--fidelity`, `--scope`, `--against`, `--context` (a folder of source material, the `context` input), `--subdir` and `--task`. Any other
flag is named as not taken, in one line, and the turn runs without it. Each other entry takes the flags in its row and names any other flag as not taken. A call with no note and no `--ground`, `--capture`, `--shell` or `--view` draws nothing: say a note is needed and show the command.

`--task` may be left out of `--capture`, `--shell` and `--view` inside a task directory whose `<subdir>/versions/index.json` exists, as for `--turn`; otherwise the entry says a folder is needed and shows the command. `--turn` (or bare text), `--ground`, `--capture`, `--shell` and `--view` are one entry each: a call that carries two says so in one line and runs nothing. A refusal from the local server (`root-missing`, `ports-busy`, `folder-unwritable`) or from a verb is the close, in the refusal's own words.

**The closing message** of a terminal turn opens with the version and what it holds: how many
screens, and which changed, by their titles (the changed sections, for a written scope), and which were restyled. Then come
the notes, and only then the page to open, by its path from the project root:
`versions/vNNN/index.html` under the folder (for ASCII, `ascii-mockups.md`; for a written scope made
without Node, `scope.md`). The folder is never what the message opens with: the workflow engine's
`references/node-summaries.md` § *In the words of the reader* holds the rule. It ends with the exact next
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
  grounding pack (when a turn builds it or adds a reference to it, or `--ground`) and, in node mode with `record` set,
  `turn-result.json` in the run folder. A browser tool's snapshots, logs and look-only
  screenshots from the look pass go to the scratch directory `scratch-dir` makes, which git
  ignores, never elsewhere in the project.

### Turn N+1, and the record folder

- A `mockup-studio` run's record folder is `.maister/tasks/mockup-studio/<YYYY-MM-DD-slug>/`. It
  always holds `orchestrator-state.yml` and `turn-result.json`.
- With `task_path` given, the turn writes under `<task_path>/<output_subdir>/` only, which is not
  the record folder. With `task_path` absent, the target is `<record folder>/<output_subdir>/`.
- **Turn N+1** is a fresh `mockup-studio` run with the same `task_path` and `output_subdir`, the new
  `note`, and `against` set to the last version that is not a clickable one, which is `latest` in
  `versions/index.json`; after a clickable turn the previous run's `values.version` is the
  clickable version, so it is not the one to pass. Its `fidelity` is the one the new turn
  names, else the one that `against`'s `manifest.json` records, which after a clickable turn is not
  the previous run's `values.fidelity`: the definition's `sketch` is a first turn's default, and a
  next turn started with none would otherwise draw a sketch over a prototype. There is no reopen
  verb.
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
