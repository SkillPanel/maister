# Maister on the Antigravity CLI

Maister ships a build for the Antigravity CLI under the same name as the Claude Code plugin,
`maister`. It has the same workflows, agents and engine, renamed into the CLI's vocabulary. This
guide is for someone who already knows the Antigravity CLI and is new to Maister: how to install
it, answer its questions, run a workflow and what the CLI does differently. What each workflow does
phase by phase is in [Workflow Details](workflows.md); this guide covers what is different here.

## Install

### Requirements

- **Antigravity CLI 1.5.25 or newer.** This is the version the build was checked against; see
  [The CLI version tried](#the-cli-version-tried).
- **Node.js 20 or newer.** Every workflow runs on the workflow engine, which needs it. Without
  Node, a workflow stops before it creates a task folder and says why. The plugin's hooks run on
  Node too.

### From the build branch

The plugin installs from the `agy/` folder of the build branch, so there is no marketplace to add.
The stable channel:

```bash
agy plugin install https://github.com/SkillPanel/maister/tree/dist/stable/agy
```

The beta channel:

```bash
agy plugin install https://github.com/SkillPanel/maister/tree/dist/beta/agy
```

The CLI copies the plugin to `~/.gemini/config/plugins/maister`. Both channels install under the
name `maister`, so installing one replaces the other. Install one channel only.

### Updating

Run the same install line again, then start a new session, so the session's instructions match the
new files. Installing the other channel also replaces the installed one.

### Removing

```bash
agy plugin uninstall maister
```

## First run

Open the CLI in your project and type:

```
/maister:init
```

`init` reads the codebase and asks you a handful of questions: whether its reading of the project
(type, language, framework, architecture, stack) is right, a short form for the project's
description, goals and team, which project documents to write, which built-in standards to start
from, and which coding standards it found in your code and configuration to keep. Taking the
recommended answer each time is a sound first setup; everything it writes can be edited later.

It writes:

- `.maister/docs/`: the project documents, the standards, and `INDEX.md`, which every workflow reads
  to find the standards that apply to a task;
- `AGENTS.md`: a section pointing the CLI at `.maister/docs/`, added to the file if it already
  exists. Its first item tells the CLI to read the docs index through the include
  `@[Project docs](.maister/docs/INDEX.md)`.

Commit them, so the rest of the team shares them. Run `init` again to refresh the docs later; it
offers to keep your edits.

## Running workflows

Each Maister command is a skill, typed `/maister:<name>` with the task after it:

```
/maister:development Add rate limiting to the login endpoint
```

`/maister:work` followed by a task reads the task, picks the workflow that fits and starts it. Use
it when you are not sure which one you need. The workflows and every other command are described in
[Workflow Details](workflows.md) and [Commands](commands.md), written there as `/maister:<name>`,
which is how you type them here too, for example `/maister:quick-plan` or
`/maister:reviews-code-risk`.

Six skills in the CLI's skill list are internal to the workflows: the workflow engine, the
orchestrator framework, the codebase analyzer, the docs manager, the implementation plan executor
and the implementation verifier. Each says so in its description. Never start one yourself; the
workflows start them.

### Where the work goes

Each workflow run gets its own task folder:

```
.maister/tasks/<workflow>/<YYYY-MM-DD-task-name>/
```

It holds the run's state (`orchestrator-state.yml`), the analysis, specification, plan, work log
and reports, many of them with an HTML page Maister draws beside them, which you can open in a
browser. The run's dashboard is one of those pages. Nothing a workflow writes about its own progress
lands outside that folder; the code changes land in your project as usual.

### Resuming

A run survives the session. To continue it, in the same session or a new one, pass its task folder
to the workflow:

```
/maister:development .maister/tasks/development/2026-10-20-rate-limiting
```

The run picks up at the first step it has not finished and asks only what is still open.

### Task folders from 2.x

There is no 2.x build for the Antigravity CLI. A task folder started on the 2.x plugin cannot be
resumed here: finish it under Claude Code or GitHub Copilot CLI on their 2.x lines, or start over on
3.x. See [Tasks started on 2.x](upgrading-from-2x.md#tasks-started-on-2x).

## Answering questions

A workflow stops to ask you things: to confirm what it found, to choose between options, and at the
end of each phase to approve the result before it moves on. Each question set is one `ask_question`
call, and the CLI's own picker shows it.

- **Options.** The recommended option comes first and is marked *(Recommended)*. Each option's
  description sits in the question's text, under the question, because the picker shows no previews.
  A sketch, where one helps, is described in the text too.
- **More details** is one of the listed options. Choosing it writes out the full context and asks
  the same question again.
- **Write-in.** The CLI adds a Write-in entry to every question. Pick it and type your own answer,
  for example to send a phase back with a correction.
- **Multi-select.** A question where you may pick several is asked as one multi-select question.
- **Several questions.** A call can hold any number of questions, one page each, with no page limit.
- **Esc.** Pressing Esc gives no answer. The workflow asks the question again.

An answer that is empty, reads `User Skipped`, or comes from a session with no terminal is never
recorded as a person's answer. The workflow asks again.

### Print mode

A headless or print-mode session has no one to answer. A workflow that reaches a question there
stops and says so. Run workflows in an interactive session.

## Permissions and the guard

Maister runs under the CLI's own permission settings and adds none of its own, apart from the
destructive-command guard below. Checkpoints are asked whatever those settings are (`request-review`
or `--dangerously-skip-permissions`), so allowing commands takes no decision away from you.

### Approvals for subagent commands

The implementation and verification runners start subagents, and a subagent's shell commands can
stop to ask for your approval in an interactive session. A nested run then waits until you answer.
Approve the commands the project's own checks need, such as its test command, when the CLI asks, or
add them to your permission settings so they run without asking.

### Git worktrees

A linked worktree keeps its git data in the main checkout's `.git` folder, which the CLI's sandbox
hides. Git then doesn't work in the session. A workflow still runs to its end, but it doesn't know the
commit it started from or which files it changed. The check at the end says so, and the finished run
can't be given a second check.

To let git read there, add the folder to `~/.gemini/antigravity-cli/settings.json` with its absolute
path:

```json
{
  "permissions": {
    "allow": ["read_file(/absolute/path/to/main-checkout/.git)"]
  }
}
```

Commands in the sandbox can then read that folder but still not write to it. Everything in it becomes
readable, `.git/config` included, so keep no password in a remote's address. Maister never adds this
rule itself. A plain clone doesn't need it.

### The destructive-command guard

The plugin ships a hook that denies a subagent's `git stash` (apart from `git stash list` and
`git stash show`), `git reset --hard`, a `git checkout` or `git restore` of files, a forced
checkout or switch, `git clean`, `git push --force` and `rm -rf` (switching to or creating a
branch goes through), so an implementer working in parallel with others cannot throw away work. A denied call
shows the reason, `Destructive command blocked for subagent '<conversation>'`, and the agent
continues without that command.

The guard judges subagents only, and only commands that lose data. It is not a guard on your own
session, and not on outward actions such as a commit, a push or a pull request, which your settings
and you decide.

The guard also reads what a subagent types into a command that is already running, and denies it by
the same rules. It judges each piece of input alone, so a command typed in pieces is not seen.

The guard covers every subagent with no exemption, the test-suite runner included: the CLI does not
tell a hook which of Maister's agents made a call. So a project check command that holds one of
these phrases, for example a test script that runs `git clean`, cannot run inside a verification on
this CLI. Run it yourself, or change the script.

The guard is a hook, so it runs only where the CLI runs the plugin's hooks. When the guard itself
fails on a subagent's command, it denies the command. But the CLI lets a call through when a hook
cannot start or runs out of time, and a plugin cannot change that: without Node on `PATH`, a
subagent's command runs unchecked.

## Models

Pick the session's model in the CLI before you start: every agent Maister starts runs on it.
Maister names no Antigravity CLI model of its own, and no agent call carries an effort.

The `subagents` block of `.maister/config.yml` chooses models per agent, per workflow and per step
for each host, as [Configuration](configuration.md#subagent-models) describes. To pin an agent or
a tier to a model here, set an `agy` cell: a tier word, `flash_lite`, `flash` or `pro`, or
`inherit` for the session's model. A Claude Code alias such as `sonnet` there is refused.

Subagents nest two levels below your session: a runner starts the implementers and reviewers it
needs, and they start nothing of their own. Each agent is started with one `invoke_subagent` call
named by its bare name.

A project definition that dispatches `general-purpose` or `Plan` fails to start that agent here: the
build maps only the `Explore` type, to `research`. Name one of Maister's own agents, or ask for the
work to be done in the session.

## What a user loses against Claude Code

The Antigravity CLI runs the same workflows, gates and records, but some of what Claude Code offers
is not there. Against Claude Code, a user of this CLI loses:

- **The run status in the terminal.** No band above the prompt and no panel at each checkpoint.
  The run's HTML dashboard in its task folder shows the same progress.
- **The reminders after a compaction or a resume.** No post-compaction reminder and no reminder when
  a run resumes. Auto-compaction can also drop the session-start reminder. If a workflow loses its
  place, run it again with its task folder, as in [Resuming](#resuming).
- **The guard's exemption.** The test-suite runner is guarded like every other subagent.
- **Page fetches inside subagents.** A subagent cannot fetch a web page; the session can.
- **The browser inside subagents.** A browser step warns and is offered without a browser.
- **A plan-mode tool.** The build's plan-only passage is used instead, so a workflow plans in its
  own document rather than in the CLI's plan mode.
- **Internal skills in the menu.** The six internal skills are listed with the others, each marked
  in its description as one a person never starts.
- **The effort setting.** Agent calls carry a model tier and no effort.
- **Nesting deeper than two levels.** A subagent cannot start a third level.
- **Preview panes.** Options are plain text in the question; a sketch sits in the text.
- **Answers taken on the session's word.** If the hook that records each answer stops writing its
  note, or the CLI sends no result to read, the answer stands on the session's word and no record
  shows who gave it.
- **Control of the CLI's updates.** The CLI updates itself, so a later release can change what the
  build reads. See [The CLI version tried](#the-cli-version-tried).
- **A 2.x build.** There is none. See [Task folders from 2.x](#task-folders-from-2x).

## For programs that start sessions

A script, a CI job or a launcher that starts Antigravity CLI sessions for Maister can take the same
steps as a person:

- Load the plugin from the `agy/` folder of the build branch, as in [Install](#install).
- Name the session that asks a question with `MAISTER_SESSION_ID`. When it is not set, the engine
  reads `ANTIGRAVITY_CONVERSATION_ID`, the CLI's own conversation variable.
- Set no host variable. The build tells the engine its host, so nothing needs declaring.
- Set `MAISTER_SUBAGENTS` before the CLI starts to say what the model tiers mean for those sessions,
  as [Configuration](configuration.md#subagent-models) describes.

A run keeps the host it was frozen with, so a run started on this CLI resumes on this CLI.

## Extending

Everything in [Extending Maister](extending.md) works the same on the Antigravity CLI, with each
command typed as `/maister:<name>`: `/maister:workflow-author` writes and checks a workflow or an
overlay, and `/maister:run` followed by a workflow's name starts it.

The engine does not search the CLI's own folders for your skills and agents, and a plugin installed
there is not swept either. A workflow or overlay that names one of your own skills therefore reaches
it only through the CLI's own lookup. [Extending Maister](extending.md) lists where each host's
skills and agents are found.

## Troubleshooting

**A command is not recognized.** Check that `maister` is installed and enabled with
`agy plugin list --json`, then start a new session. The session-start instructions come at the start
of a session, so a session that was already open does not have them.

**The guard does not block a destructive command, or a question is never picked.** The plugin's hooks
may not be running. Check that `agy plugin list --json` shows `maister` enabled at the version you
installed. If it does, start a new session: a hook is read when the session starts. A hook that
still does nothing is a bug to report, with the CLI version.

**A question is asked again.** The answer was empty, `User Skipped`, or an Esc, so nothing was
recorded. Answer it again in the picker. In a print-mode session nobody can answer; run the workflow
in an interactive session instead.

**A run stops with a pointer to a file that is missing.** Some skills ship as a `SKILL.md` with
continuation files beside it, because the CLI caps a skill's size. Reinstall the plugin from the
build branch, then start a new session.

**A subagent waits for an approval.** A subagent's shell command is asking. Answer it, or allow the
command as described in [Approvals for subagent commands](#approvals-for-subagent-commands).

**A subagent is denied a command.** The destructive-command guard stopped it. That is intended. If a
project check needs one of those phrases, run that check yourself, as described in
[The destructive-command guard](#the-destructive-command-guard).

**A workflow fails to start an agent.** The agent's type has no mapping on this CLI, as in
[Models](#models). Name one of Maister's own agents.

**An update did not take effect.** Run the install line again, then start a new session.

## The CLI version tried

The build was checked against **Antigravity CLI 1.5.25**. The continuous integration job that
installs the published build runs that version: it checks the release archive's sha256, runs the
CLI's own `agy plugin validate --strict --json` on the published tree, installs it, and lists it.

The CLI updates itself, so a later release can change the hook payload, the shape of an answer or
the plugin layout that this build reads. If a later version misbehaves, check which version you
run with `agy --version`, and report what you see with that version.
