# Maister on Codex

Maister ships a build for the Codex CLI under the same name as the Claude Code plugin, `maister`.
It has the same workflows, agents and engine, renamed into Codex's vocabulary. This guide is for
someone who already knows Codex and is new to Maister: how to install it, trust its hooks, run a
workflow and answer its questions. What each workflow does phase by phase is in
[Workflow Details](workflows.md); this guide covers what is different on Codex.

## Install

### Requirements

- **Codex CLI 0.173 or newer.**
- **Node.js 20 or newer.** Every workflow runs on the workflow engine, which needs it. Without
  Node, a workflow stops before it creates a task folder and says why. The plugin's hooks run on
  Node too.

### From the marketplace

The stable channel:

```bash
codex plugin marketplace add SkillPanel/maister --ref dist/stable
codex plugin add maister@maister-plugins
```

The beta channel:

```bash
codex plugin marketplace add SkillPanel/maister --ref dist/beta
codex plugin add maister@maister-plugins-beta
```

Keep the `--ref`. Each new build lands on that branch, and Codex updates a marketplace only when
the branch it was added at moves. Added without `--ref`, Codex reads the marketplace file on the
repository's default branch, which lists the stable build too, but your copy then changes only when
that branch moves, not when a build is published.

Install one channel only. To switch, remove the other first, for example:

```bash
codex plugin remove maister@maister-plugins
codex plugin marketplace remove maister-plugins
```

### Updating

```bash
codex plugin marketplace upgrade
```

This fetches the branch each marketplace was added at and reinstalls its plugins from it. When
nothing new was published it says everything is up to date. Then start a new session, so the
session's instructions match the new files. Every update asks you to trust the hooks again (see
[Trusting the hooks](#trusting-the-hooks)).

### Trusting the hooks

Maister's hooks give a session its instructions at the start, stop a subagent's destructive
commands, and record who answered each question. Codex runs a plugin's hooks only once you trust
them. In a project Codex has not opened before, the first session asks **Trust this folder?**
first; trust the folder, and the session then opens with **Hooks need review**: choose **Review
hooks** to read each one first, or **Trust all and continue**. If you choose **Continue without
trusting**, the plugin's skills still load, but none of its hooks runs: no instructions at the
start and no destructive-command guard, and your answers are taken on the session's word, with no
record of who answered each question.

Codex keeps the trust per hook and asks again when a hook's command changes. Each of Maister's
four hooks runs from the folder its version is installed in, so every update changes all four
commands: the first session after an update asks again, and the session-start instructions, the
destructive-command guard and the record of your answers stay off until you trust the hooks
again. To review or trust them later, open the `/hooks` screen, pick a hook and press `t`.

## First run

Open Codex in your project and type:

```
$maister:init
```

`init` first asks whether to turn on Codex's question picker for this project (see
[Answering questions](#answering-questions)). Then it reads the codebase and asks you a handful of
questions:

1. whether its reading of the project (type, language, framework, architecture, stack) is right;
2. a short form for the project's description, goals and team;
3. which project documents to write (vision, roadmap, tech stack, architecture);
4. which built-in standards groups to start from (global and testing always, plus those that fit
   the stack: frontend, backend, data, cli, mobile, jobs, infra);
5. which coding standards it found in your code and configuration to keep, grouped by how sure it
   is, and how to settle any that conflict with the built-in set.

Taking the recommended answer each time is a sound first setup; everything it writes can be edited
later.

It writes:

- `.maister/docs/`: the project documents, the standards, and `INDEX.md`, which every workflow
  reads to find the standards that apply to a task;
- `AGENTS.md`: a section pointing Codex at `.maister/docs/`, added to the file if it already
  exists. Codex does not expand an `@` import, so the section tells the session to read
  `.maister/docs/INDEX.md` before it works;
- `.codex/config.toml`, when you turned the picker on for the project. Codex's default sandbox
  keeps `.codex` read-only, so this write asks you to approve running it outside the sandbox
  (see [Permissions and the sandbox](#permissions-and-the-sandbox)).

Commit them, so the rest of the team shares them. Run `init` again to refresh the docs later; it
offers to keep your edits.

## Running workflows

Codex has no plugin slash commands. Each Maister command is a skill, typed `$maister:<name>`
with the task after it:

```
$maister:development Add rate limiting to the login endpoint
```

Typing `$` opens Codex's skill picker, which lists Maister's skills with the rest.

`$maister:work` followed by a task reads the task, picks the workflow that fits and starts it.
Use it when you are not sure which one you need. The workflows and every other command are
described in [Workflow Details](workflows.md) and [Commands](commands.md), written there as
`/maister:<name>`; on Codex type the same name after `$`, for example `$maister:quick-plan` or
`$maister:reviews-code-risk`.

Six skills in the picker are internal to the workflows: the workflow engine, the orchestrator
framework, the codebase analyzer, the docs manager, the implementation plan executor and the
implementation verifier. Each says so in its description. Never start one yourself; the workflows
start them.

### Where the work goes

Each workflow run gets its own task folder:

```
.maister/tasks/<workflow>/<YYYY-MM-DD-task-name>/
```

It holds the run's state (`orchestrator-state.yml`), the analysis, specification, plan, work log
and reports, many of them with an HTML page Maister draws beside them, which you can open in a
browser. The run's dashboard is one of those pages. Nothing a workflow writes about its own
progress lands outside that folder; the code changes land in your project as usual.

### Resuming

A run survives the session. To continue it, in the same session or a new one, pass its task folder
to the workflow:

```
$maister:development .maister/tasks/development/2026-10-20-rate-limiting
```

The run picks up at the first step it has not finished and asks only what is still open.

### Task folders from 2.x

There is no 2.x build for Codex. A task folder started on the 2.x plugin cannot be resumed here:
finish it under Claude Code or GitHub Copilot CLI on their 2.x lines, or start over on 3.x. See
[Tasks started on 2.x](upgrading-from-2x.md#tasks-started-on-2x).

## Answering questions

A workflow stops to ask you things: to confirm what it found, to choose between options, and at the
end of each phase to approve the result before it moves on.

### The question picker

Codex's question picker is a list you pick from: numbered options with a description under each,
the recommended one first and marked *(Recommended)*. Codex adds **None of the above** to every
question; pick it and add a note (Tab) to answer in your own words, for example to send a phase
back with a correction. Several questions in one call are pages; ←/→ moves between them, and Enter
sends them all.

The picker is a Codex feature marked under development in Codex 0.173, and it is off unless a
config file turns it on. `$maister:init` offers to turn it on for the project, by adding this line
to the project's `.codex/config.toml`:

```toml
[features]
default_mode_request_user_input = true
```

Codex reads a project's `.codex/config.toml` only once it trusts the project, and a session that is
already running does not pick the line up: the picker works from the next session on. To turn the
picker on in every project, add the same line under `[features]` in your own `~/.codex/config.toml`.

### Typed answers

Without the picker, a question is printed in the session and the turn ends. Type your answer as
your next message: the option's name or number, or your own words. The workflow carries on from
it. A question you skip or send back empty is not an answer, and a checkpoint it was meant for
stays open; the run asks it again.

### What a question can hold

- At most three questions in one call, each with at most three options of its own besides None of
  the above. A workflow with more to ask asks them in turns.
- No previews beside an option: a sketch, where one helps, sits in the option's description.
- No multi-select. A question where you may pick several comes as one yes-or-no question per item.

## Permissions and the sandbox

Maister runs under Codex's own approval and sandbox settings and adds none of its own, apart from
the destructive-command guard below.

In Codex's default sandbox the project's `.git` and `.codex` folders are read-only and the network
is off. So:

- **A commit asks.** A step that writes to git, such as a commit at the end of a run or
  `$maister:update-branch`, asks you to approve running outside the sandbox. Approve it, or run
  that step yourself.
- **Turning the picker on asks.** When you say yes to the picker in `$maister:init`, the line it
  adds to `.codex/config.toml` asks you to approve running outside the sandbox. Approve it, or add
  the line yourself.
- **The web asks.** A research step that fetches a page asks for network access, and a session
  with no web tool reads only what is in the project. Put the sources a research task needs in its
  question.

The verification's review needs no git write: Maister keeps the objects it writes inside the run's
task folder when `.git` is read-only.

### The destructive-command guard

The plugin ships a hook that denies a subagent's `git stash`, `git reset --hard`, a
`git checkout` or `git restore` of files, a forced checkout or switch, `git clean`,
`git push --force` and `rm -rf` (switching to or creating a branch goes through), so an implementer working in
parallel with others cannot throw away work. It judges subagents only, and only commands that lose
data. It is not a guard on the main session, whose commands are left to your approval settings, and
not on outward actions — a commit, a push, a pull request — which your settings and you decide. A
denied command shows as blocked by a PreToolUse hook, and the agent continues without it.

On Codex the guard covers every subagent, the test-suite runner included: Codex does not tell a
hook which of Maister's agents made a call. So a project check command that holds one of those
phrases, for example a test script that runs `git clean`, cannot run inside a verification on
Codex. Run it yourself, or change the script.

The guard is a hook, so it runs only once you trust the plugin's hooks.

## Models and cost

Pick the session's model with `/model` before you start: most agents run on it. Maister's own
defaults on Codex:

| Agents | Model |
|---|---|
| The clerical agents (project analysis, task classification, the test-suite runner, the agent that draws a page on request, the question reader) and the codebase scouts Maister starts | `light`: `gpt-6-luna` at high reasoning effort |
| The docs operator and the standards scanner | your session's model |
| The three reviewers and the specification audit | `deep`: `gpt-6.2-astra` |
| Implementers | the tier the plan gives each task group, up to `deep`; `standard` is `gpt-6.2-sol` |
| Every other agent | your session's model |

The `subagents` block of `.maister/config.yml` chooses models per agent, per workflow and per step
for each host, as [Configuration](configuration.md#subagent-models) describes. A `codex` cell is a
model id as Codex's `/model` lists it, or `inherit` for the session's model; a Claude Code alias
such as `sonnet` there is refused. The effort travels on each agent call as `reasoning_effort`.

## Differences from Claude Code

- **`$maister:<name>`, not slash commands.** Codex lists a plugin's skills under `$`; it has no
  plugin slash commands.
- **Agents run as general subagents.** Codex has no registered agent types for a plugin, so each
  of Maister's agents is a general subagent told to read its definition, and Codex's agent views
  show it by a task name such as `task_group_implementer`.
- **The guard covers every subagent.** See [The destructive-command guard](#the-destructive-command-guard).
- **The picker is optional.** It is under development in Codex, off until a config turns it on,
  and every question falls back to a typed answer without it. See
  [Answering questions](#answering-questions).
- **Smaller questions.** At most three questions and three options per call, with no
  multi-select.
- **`codex exec` cannot ask questions.** A workflow stops at its first question there. Run
  workflows in the interactive terminal.
- **No reminder after compaction.** On Claude Code, a reminder after a compacted context points
  the model back at the run's state. Codex has no such moment. If a workflow loses its place after
  `/compact`, run the workflow again with its task folder, as in [Resuming](#resuming).
- **Hooks on Windows are untested.** The hooks run as shell commands that start Node. They are
  tested on macOS and Linux; on Windows the guard and the instructions at the start may not run.
- **Git writes and the web ask.** See [Permissions and the sandbox](#permissions-and-the-sandbox).
- **No `@` import of the docs index.** `AGENTS.md` names `.maister/docs/INDEX.md` in a plain line
  instead, which the session follows.
- **No status display beside the session.** Claude Code draws the run's progress beside the
  session; Codex has no such display. The run's HTML dashboard in its task folder works the same.

## Extending

Everything in [Extending maister](extending.md) works the same on Codex, with each command typed
as `$maister:<name>`: `$maister:workflow-author` writes and checks a workflow or an overlay, and
`$maister:run` followed by a workflow's name starts it.

## Troubleshooting

**A skill is missing from the `$` picker.** Check that `maister` is installed and enabled with
`codex plugin list`, then start a new session.

**A session starts with no Maister instructions, and a subagent's destructive command is not
blocked.** The hooks are not trusted, so neither the start reminder nor the guard runs, and the
run records your answers on the session's word with no record of who answered. Trust them on the
`/hooks` screen, or start a new session and trust them when Codex asks, as in
[Trusting the hooks](#trusting-the-hooks).

**Every question is printed as text.** The picker is off, or was turned on in this session: start a
new one. Turn it on as in [The question picker](#the-question-picker), or answer each question as
your next message.

**A command was blocked by a PreToolUse hook.** The destructive-command guard stopped a subagent's
destructive command. That is intended.

**An update did not arrive.** Run `codex plugin marketplace upgrade`. If it says everything is up to
date although a new version was published, check that the marketplace was added with
`--ref dist/stable` or `--ref dist/beta`.
