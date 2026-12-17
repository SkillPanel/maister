# Maister on oh-my-pi (experimental)

Maister has an experimental build for [oh-my-pi](https://github.com/can1357/oh-my-pi) (`omp`),
generated from the same source as every other host and renamed into omp's vocabulary. It is
**not published yet**: there is no branch or marketplace to install it from, so you build it from
a checkout and link it. It has been run on omp 19.7.0 only. This guide covers what is different on
omp; what each workflow does phase by phase is in [Workflow Details](workflows.md).

## Install

### Requirements

- **omp 19.7.0.** The build is tested on that release; no older floor is established.
- **Node.js 20 or newer** on your `PATH`. The workflow engine and every hook script run on Node,
  started by the build's extension module. Without Node, the command guard blocks every shell call
  a subagent makes, and the session-start reminder is left out.
- **An interactive session for checkpoints.** omp's `ask` tool exists only where a person can
  answer, so a print run (`omp -p`) has no question tool at all: a workflow there stops at its first
  checkpoint and says what it would ask.

### Build and link

```bash
make build                      # in a checkout of this repository; the tree is dist/omp
omp plugin link "$PWD/dist/omp"
```

A link is user-wide: every omp session on the machine loads Maister until you remove it with
`omp plugin uninstall maister`. `make build` replaces `dist/omp` whole, so rebuild between
sessions, never under a running one.

Do not also list the extension under omp's `extensions` setting: the linked package already loads
it, and a second copy adds every reminder twice.

## Running a workflow

The link route names commands by file, without the plugin prefix:

| Instead of | Type |
|---|---|
| `/maister:work` | `/work` |
| `/maister:reviews-spec` (and the other review commands) | `/reviews-spec` |
| a skill such as `/maister:init` or `/maister:development` | `/skill:maister:init`, `/skill:maister:development` |

The model loads a skill by reading its `skill://` URI (`skill://maister:development`). Internal
skills are hidden from omp's skill catalog but still load by URI, which is how the orchestrators
reach them.

omp also reads plugin roots it is handed with `--plugin-dir` or the `pluginDirs` setting, and
names their commands `/maister:<name>`. Such a root discovers no agents and loads no extension
(no command guard, no reminder), so use it only beside the link, never instead of it.

## Checkpoints and questions

Each checkpoint is one `ask` form the engine prints whole: a radio per option, the recommended
one marked `(Recommended)` in its label, More details last, and nothing chosen in advance. omp adds
a field for a typed answer to every question, so there is no Other option. If the form times out
with nothing chosen, omp reports no answer and the checkpoint is asked again, never answered for
you.

## Subagents and models

- Each agent is one `task` call by its bare name (`gap-analyzer`, `implementation-planner`), and
  `wait` collects its reply. The `Explore` agent the workflows name, a Claude Code built-in, runs as omp's built-in `scout`.
- The implementation and verification loops run in your session, not in a runner subagent: omp
  lets a subagent start no subagent of its own by default (`task.maxRecursionDepth` 1).
- An agent runs on your session's model. A model set for omp in `.maister/config.yml` (an `omp`
  cell, `provider/model-id` with an optional `@upstream` or `:level`, see
  [Configuration](configuration.md)) reaches the call only when omp allows a model per call
  (`task.perCallModel`). No effort is ever sent.

## The command guard

The extension runs Maister's guard on every `bash` call a subagent makes, the same rules as on
Claude Code: `git reset --hard`, `git clean`, a `git stash`, force pushes, `rm -rf` and the rest
are refused, and only `test-suite-runner` is exempt, for the check commands it runs as spelled. A
subagent's `eval` cell that starts a shell or a process (its `sh` helper, a shell magic, the
process APIs) is refused too, with a pointer to `bash`, since omp runs those without a tool call
the guard could read. Your own session's calls are left to omp's approvals.

## What is different

- **No run status in the terminal.** The band above the prompt and the checkpoint panel are drawn
  by a Claude Code hooks module that omp does not load. The run's dashboard and pages are written
  as on every host.
- **No question hooks.** The answer is the `ask` tool's result, so nothing hands a question over
  or records who answered.
- **No 2.x line.** A task directory written by Maister 2.x is refused by the resume check, as on
  Codex, the Antigravity CLI and opencode.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Every subagent shell command is blocked, "Node could not run it" | Node 20 or newer is not on the `PATH` omp starts processes with. Install it, then start a new session. |
| Every reminder appears twice | The extension loads twice: remove it from omp's `extensions` setting, since the link loads it. |
| A workflow stops at its first checkpoint saying what it would ask | The session has no `ask` tool: it is a print or scripted run. Continue in an interactive session. |
| `/maister:work` is not found | A linked tree names commands by file: type `/work`. |
