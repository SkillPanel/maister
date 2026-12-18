# Contributing

## License

This project is MIT-licensed (see `LICENSE`). Contributions are accepted under the same
license as the project — inbound = outbound. There is no CLA, and there has been a single
author to date.

## Making a change

1. Make your change under `plugins/maister/` (or the relevant top-level directory). The Copilot
   CLI, Codex, Antigravity CLI, opencode and oh-my-pi builds are generated from it and never
   committed.
2. `make build` — regenerate `plugins/maister/interface.json` and build the Copilot CLI variant
   into `dist/copilot/`, the Codex variant into `dist/codex/`, the Antigravity CLI variant into
   `dist/agy/`, the opencode variant into `dist/opencode/` and the experimental oh-my-pi variant
   into `dist/omp/`, which git ignores. The five generators are `platforms/copilot-cli/build.sh`,
   `platforms/codex/build.sh`, `platforms/agy/build.sh`, `platforms/opencode/build.sh` and
   `platforms/omp/build.sh`, which share `platforms/lib.sh`.
3. `make validate` — build all five variants afresh, then lint them and the plugin source. The
   Antigravity CLI variant lint (`tests/agy-variant-lint.mjs`) holds what only that build must
   hold: its root manifest and four hooks, the skill size cap and the `agy` passages; the
   oh-my-pi variant lint (`tests/omp-variant-lint.mjs`) its package, extension module and
   `omp` passages.
4. `make test` — run the engine verb suite (`tests/`). It builds its own copy of each variant
   first. Needs Node 20 or newer and nothing installed.
5. `make test-mod` — when you change `hooks/display.mjs` or its contract in `types/`: the
   Claude Code CLI validates the plugin and runs the hooks module's tests (`tests/mod/`).
   Skipped where the `claude` CLI is not installed.
6. Commit the source change, with `plugins/maister/interface.json` when `make build` changed it.
   Nothing under `dist/` is committed: CI publishes the builds to the `dist/beta` and
   `dist/stable` branches, with the Codex marketplace file at each branch's root. The oh-my-pi
   build is experimental and not published: try it locally with `omp plugin link dist/omp`
   (`platforms/omp/README.md`).
   `bash tests/publish-dist-proof.sh --no-push` proves that publish locally, against scratch
   repositories, without a push.

After editing a workflow definition under `plugins/maister/skills/workflow-engine/workflows/`, run
`make diagram` and `make reference` as well: the first regenerates the diagram beside each
definition, the second `docs/workflow-reference.md`, the page that lists each built-in's inputs,
steps, checkpoints and declared outputs. `make validate` fails while either is stale. `make smoke`
runs the engine verbs and the hooks through a shell from a path holding a space.

`make validate` checks that every command `hooks.json` names resolves on disk and that the
three marketplace files (Claude Code's, Copilot's and Codex's) agree on the marketplace name, and
the first two on the version, plus the Codex variant lint (`tests/codex-variant-lint.mjs`), the opencode variant lint
(`tests/opencode-variant-lint.mjs`) and the oh-my-pi variant lint (`tests/omp-variant-lint.mjs`), which hold what only
the Codex, opencode or oh-my-pi build must hold, the flat-command,
no-colon, picker-rendering and plugin-root-vocabulary lints, and the guide template lint
(`tests/guide-template-lint.mjs`), which holds every workflow guide to the step template's
structure, and the frontmatter lint (`tests/frontmatter-lint.mjs`), which holds every skill,
agent and command frontmatter to valid YAML.

`make test` runs the workflow engine's verbs the way a driver runs them — `validate`,
`resolve`, `write-state` (the freeze, merges and refusals), the dashboard projection, a gate
suspended and answered, a sub-run waited on and adopted, `run-complete` and `sync-plan` —
against committed fixtures under `tests/fixtures/`, each test in its own scratch copy. It uses
Node's built-in test runner only. Keep tests and fixtures under `tests/`, never under
`plugins/`: every build copies the plugin directory whole. A change to an engine script
should arrive with a test here that fails without it.

To measure what a workflow run costs in model turns, tokens and time per step, use
`tools/engine-turns.mjs` on the transcripts a run leaves: `tools/engine-turns.md` says how, and
`tests/benchmark/` holds the story it is meant to run.

## Scope

This file covers the contribution loop only. It does not enumerate skills, agents, or
commands — those are self-describing via frontmatter; see `CLAUDE.md` for how the
repository is laid out. It does not describe runtime behavior either — that lives in each
skill's `SKILL.md` and in the agent files under `plugins/maister/agents/`.
