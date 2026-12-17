# Maister for oh-my-pi (experimental)

Structured, standards-aware SDLC workflows as oh-my-pi (`omp`) skills, commands and agent
definitions, with an extension module that wires the plugin's hooks to omp's events. This
directory is the omp variant; everything in it is generated from the Claude Code plugin, so the
hosts stay one codebase with their own vocabularies.

The build is experimental and not published: it has been run on omp 19.7.0 only, and there is no
branch or marketplace to install it from yet.

## Install

Build a checkout with `make build`; the tree is `dist/omp`. Link it:

```bash
omp plugin link /path/to/maister/dist/omp
```

The link is user-wide: every omp session loads Maister until `omp plugin uninstall maister`.
Rebuild between sessions, never under a running one. Do not also list `extension.mjs` under omp's
`extensions` setting: the package already loads it, and a second copy doubles every reminder.

## Requirements

- omp 19.7.0
- Node.js 20 or newer on `PATH`: the engine and every hook script run on it. Without it the command
  guard blocks every shell call a subagent makes.
- An interactive session for checkpoints: a print run (`omp -p`) has no `ask` tool.

## Usage

- Commands are named by file: `/work`, `/reviews-spec`, `/reviews-code-risk`,
  `/reviews-simplicity`, `/reviews-spec-audit`. A skill runs through omp's skill command,
  `/skill:maister:development`, and the model loads one by reading `skill://maister:development`.
- An agent is one `task` call by its bare name; `wait` collects the reply. `Explore` runs as omp's
  `scout`. The implementation and verification loops run in the main session.
- The plugin root is the folder holding this `package.json`; the session-start reminder names it,
  and a subagent's system prompt is given it.
- The run's dashboard and pages are written as on every host; there is no run status drawn in the
  terminal.

The full guide is [Maister on oh-my-pi](https://github.com/SkillPanel/maister/blob/master/docs/omp.md).
