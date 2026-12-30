# Maister on GitHub Copilot CLI

Maister ships a build for GitHub Copilot CLI under the same name as the Claude Code plugin,
`maister`. It has the same workflows, agents and engine, renamed into Copilot's vocabulary. This guide is for
someone who already knows Copilot CLI and is new to Maister: how to install it, run a workflow,
answer its questions, and keep a long run from stalling on permissions. What each workflow does
phase by phase is in [Workflow Details](workflows.md); this guide covers what is different on
Copilot.

## Install

### Requirements

- **GitHub Copilot CLI at the minimum version the [README](../README.md#quick-start) gives, or newer.** That release is the first whose hook input names the
  subagent that made a call, which the destructive-command guard needs.
- **Node.js 20 or newer.** Every workflow runs on the workflow engine, which needs it. Without
  Node, a workflow command stops before it creates a task folder and says why. The plugin's hooks
  run on Node too, so they need neither bash nor `jq`.

### From the marketplace

The stable channel:

```bash
copilot plugin marketplace add SkillPanel/maister
copilot plugin install maister@maister-plugins
```

The beta channel:

```bash
copilot plugin marketplace add 'SkillPanel/maister#beta'
copilot plugin install maister@maister-plugins-beta
```

Quote the beta source: an unquoted `#` starts a comment in most shells.

Copilot reads its own marketplace file and lists one plugin, `maister`. In 2.x the Copilot plugin
was called `maister-copilot`; that entry is gone, and `copilot plugin update` will not find it.
Uninstall it once (`copilot plugin uninstall maister-copilot@maister-plugins`, or
`@maister-plugins-beta` if you were on the beta channel, `@maister-plugins-2x` from the 2.x line)
and install `maister` as above. The project's `.maister/` folder is not touched.

Install one channel only. To switch, uninstall the other first, for example
`copilot plugin uninstall maister@maister-plugins`.

### Updating

```bash
copilot plugin update maister@maister-plugins
```

Use `maister-plugins-beta` on the beta channel. The update replaces the plugin's files at once,
under any session that is open, so finish or stop a run first. Then start a new session, so the
session's instructions match the new files.

### Running a local checkout

To run a clone of the repository instead of an installed copy, build it with `make build`, then
load the build with `--plugin-dir` and `--add-dir`:

```bash
copilot --plugin-dir /path/to/maister/dist/copilot \
        --add-dir /path/to/maister/dist/copilot
```

Run `make build` again after pulling or editing.

`--plugin-dir` loads the plugin. `--add-dir` only grants file access to the folder; it loads
nothing. You need both when the checkout sits outside your project: the workflows run scripts from
the plugin's folder, and without `--add-dir` Copilot treats that folder as outside the workspace
(see [Permissions](#permissions)).

## First run

Open Copilot CLI in your project and run:

```
/maister:init
```

`init` reads the codebase, then asks you a handful of questions:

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
- `.github/copilot-instructions.md`: a section pointing Copilot at `.maister/docs/`, added to the
  file if it already exists.

Commit both, so the rest of the team shares them. Run `init` again to refresh the docs later; it
offers to keep your edits.

## Running workflows

Copilot names a plugin's commands under the plugin, so every Maister command is typed
`/maister:<name>`, as on Claude Code. A bare `/development` is reported as an unknown command.

Give a workflow a task in plain words:

```
/maister:development Add rate limiting to the login endpoint
```

### Picking a workflow

`/maister:work <task>` reads the task, picks the workflow that fits and starts it. Use it
when you are not sure which one you need. To choose yourself:

| Command | Use it for |
|---|---|
| `development` | Features, enhancements and bug fixes: analysis, specification, plan, test-driven implementation and verification, with a pause for your review between phases. |
| `research` | A question to answer before building: gathers evidence from the codebase and the pages it can fetch, and writes a report with a recommendation. See [Research and the web](#research-and-the-web). |
| `performance` | Slow code: finds bottlenecks by reading the code (N+1 queries, missing indexes, quadratic loops, blocking I/O), then fixes them like a development run. |
| `migration` | Moving to another library, platform or architecture pattern, step by step, with rollback planning and compatibility checks. |
| `product-design` | A fuzzy idea: explores the project, proposes the scope, decides with sketches and ends with a product brief and its screens. |
| `mockup-studio` | One set of UI mockups: draws one new version of the screens you describe, beside the earlier versions, and stops. |
| `second-check` | A finished run whose open points you have since dealt with: checks its change again, says of each point whether it is gone, and changes nothing. |
| `quick-plan` | A bounded change: drafts a plan that follows your standards, asks you to approve it, then implements it. |
| `quick-dev` | A small change you want made directly, with your standards applied and checked at the end. |
| `quick-bugfix` | A bug with a clear symptom: reproduces it with a failing test first, then fixes it. |
| `quick-design` | A small design question: lays out the options, recommends one, asks you once and writes a one-page decision record. |
| `update-branch` | Brings the branch up to date with its default branch: merges it, runs the checks and commits. An unfinished run's start commit moves past the merged-in work. Pass `--onto <branch>` when the branch was cut from another. |
| `reviews-spec`, `reviews-code-risk`, `reviews-simplicity`, `reviews-spec-audit` | One review on its own: whether a change obeys its spec, what in it can break or leak where the project runs, complexity it does not need, and a specification audit. |

The seven workflows at the top are described in full, with their flags, in
[Workflow Details](workflows.md); every command is listed in [Commands](commands.md).

### Research and the web

Copilot CLI has web search built in, but GitHub turns it on account by account, on its side, and
not every account has it yet. To get it:

1. Turn on "Copilot can search the web using model native search" in your GitHub Copilot settings.
2. Sign out and back in (`/logout`, then `/login`) so new sessions pick up the change.

Even then a session may have no search until GitHub enables it for your account. There is no
local switch for it; `--experimental` does not turn it on. When search is available, Copilot shows
"Searching the web" in the session. Maister's research agents name Copilot's search tool, so they
use it wherever Copilot offers it to them; check a research run's sources to see whether it did.

Until then, the research agents read pages at addresses they already know or that you give them.

- **Give the run its sources.** Put the URLs that matter in the research question.
- **What works well:** questions about your codebase and about well-documented libraries, whose
  official docs and READMEs the agents can read.
- **What is weak:** anything that needs discovery, such as recent releases, vendor or market scans
  and third-party comparisons. The run leans on the model's own knowledge instead.
- **Allow the sites it needs.** Fetches follow Copilot's URL permission rules (`url(...)` rules,
  `--allow-url`, `--allow-all-urls`). A subagent cannot stop to ask, so under stricter settings
  allow the domains a research task needs before you start it.
- **A search server you add does not reach research.** A search MCP server added to Copilot
  reaches Copilot's built-in agents, but not Maister's research agents, whose tool lists are fixed.

### Where the work goes

Each workflow run gets its own task folder:

```
.maister/tasks/<workflow>/<YYYY-MM-DD-task-name>/
```

It holds the run's state (`orchestrator-state.yml`), the analysis, specification, plan, work log
and reports, many of them with an HTML page Maister draws beside them, which you can open in a browser. Both hosts get the same pages, drawn the same way. Nothing a workflow
writes about its own progress lands outside that folder; the code changes land in your project as
usual.

### Resuming

A run survives the session. To continue it, in the same session or a new one, pass its task folder
to the workflow's command:

```
/maister:development .maister/tasks/development/2026-10-20-rate-limiting
```

The run picks up at the first step it has not finished and asks only what is still open.

### Task folders from 2.x

A task folder started on the 2.x plugin cannot be resumed on 3.0. Given one, the command refuses
it, changes nothing, and tells you how to install the 2.x line to finish it there:

```bash
copilot plugin marketplace add SkillPanel/maister#release/2.x
copilot plugin install maister-copilot@maister-plugins-2x
```

Or carry a development, research or product-design task over as background for a new run:

```
/maister:development --context=.maister/tasks/development/2025-06-02-old-task Finish the export feature
```

The new run copies the old folder in as reading material and starts from its first phase. See
[Tasks started on 2.x](upgrading-from-2x.md#tasks-started-on-2x).

## Answering questions

A workflow stops to ask you things: to confirm what it found, to choose between options, and at the
end of each phase to approve the result before it moves on. Copilot shows these as its own forms:

- A single question is a list. The first option is highlighted; ↑/↓ moves, Enter accepts.
- Several questions at once are a form with a tab per field. Tab moves to the next field,
  Shift+Tab back.
- Copilot adds **Other (type your answer)** to every list. Pick it to answer in your own words,
  for example to send a phase back with a correction.

Copilot shows each option's label and nothing else. Maister writes its questions for that: the
recommended option comes first and is marked *(Recommended)*, and the reason for the
recommendation and what each choice leads to are in the question text above the list. Read the
question, not just the options.

Every pause between phases asks in the session, whatever your permission settings. Allow-all
approves tools; it does not answer a workflow's questions.

### Autopilot stops at every approval

Under Copilot's autopilot mode the work of a run goes on, and Copilot answers the questions a step
asks inside its work itself. Those answers are shown as "Answered by the host" in the checkpoint's
more details and tagged "Copilot" on the dashboard, and "You made N choices" does not count them.
Every checkpoint waits for a person: the engine refuses an approval nobody gave, so the run stops
at the first one. Switch Copilot to interactive mode and resume the run, and it asks the checkpoint
again.

A question you skip or cancel, or send back empty, is treated the same way: it is not an answer,
and a checkpoint it was meant for stays open.

The check starts with the first question the plugin's hook reports on in a run. Until then a run
has no record of who answered, and its answers are saved as they always were: an answer given
before the hook first reports, autopilot's included, counts as yours.

This is not the same as allow-all. Allow-all approves tool calls and still leaves every question
to you; autopilot answers the in-step questions and leaves the approvals waiting.

If a checkpoint keeps being refused in interactive mode although you answered it, the hook that
records your answers has stopped reporting. Check that plugin hooks are enabled, that `node` is on
your path and that Copilot was started inside the project, then resume the run so it
asks the checkpoint again. If it still cannot report, delete `.ask.result.used.json` from the run's
task directory (`.maister/tasks/<type>/<YYYY-MM-DD-name>/`). The run then accepts approvals without
this check, so until the hook reports again it cannot tell your approval from one autopilot gave.

## Permissions

Maister runs under Copilot's own permission settings and adds none of its own, apart from the
destructive-command guard below.

### Approving the engine's commands

The workflow engine records each step in two moves: the run writes the change to a small file,
`.state-patch.json`, then runs a `node` command that reads that file and deletes it. The file sits in
the run's task directory, or for a run's first step in a folder git ignores under `.maister/scratch/`.
With Copilot's normal approval, you are asked before the first file edit and the first `node` command,
and before some other shell commands the run makes (tests, commands with pipes). An unattended run
needs both allowed: `--allow-tool=write` and `--allow-tool=shell`. Three ways to keep a run
flowing:

- **Approve `node` for the session** when Copilot asks. Later `node` commands in that session run
  without asking. Everything else is still asked about. This is the narrower choice.
- **Allow all** (`/allow-all`, or start with `--allow-all`). Every tool runs without asking,
  for the whole session: file edits, shell commands and the engine's writes alike. Use it in a
  project where you are happy for the run to change files and run commands unattended. Copilot
  still asks about a few command shapes even then. Allow-all leaves the workflow's questions to
  you; autopilot answers the in-step ones and stops at every approval (see
  [Autopilot stops at every approval](#autopilot-stops-at-every-approval)).
- **Allow paths** (start with `--allow-all-paths`). Copilot asks "Allow path access" when a
  command names a path outside the project, such as a plugin loaded from a local checkout. With
  normal approval you may see that question during a run; this flag stops it and leaves tool
  approval as it is. Allow all covers it too.

### Subagents cannot ask

Most of a workflow's work is done by Maister's subagents. A subagent cannot stop to ask you for
permission: a command it needs that your settings do not already allow is denied, and Copilot
reports "Permission denied and could not request permission from user". The agent then works
around it or the step fails.

So anything a subagent needs must already be allowed before it runs. The plugin's own folder,
where the engine's scripts live, already is when the plugin is installed: Copilot allows commands
touching a folder under `~/.copilot/installed-plugins/` without asking, in the main session and in
subagents. Only a local checkout loaded with `--plugin-dir` from outside your project needs
allowing; add it with `--add-dir` as shown in
[Running a local checkout](#running-a-local-checkout).

### Copilot's shell validator

Copilot refuses some command shapes outright, whatever you have allowed, for example
`kill $(cat server.pid)` or commands with certain shell expansions ("Command blocked: contains
dangerous shell expansion patterns"). Maister's agents choose another way and carry on, but each
refusal costs a retry.

### The destructive-command guard

The plugin ships a hook that denies a subagent's `git stash`, `git reset --hard`, a
`git checkout` or `git restore` of files, a forced checkout or switch, `git clean`,
`git push --force` and `rm -rf` (switching to or creating a branch goes through), so an implementer working in
parallel with others cannot throw away work. Its scope is that and no more: it judges subagents
only, and only commands that lose data. It is not a guard on the main session, whose commands are
left to your permission settings, and not on outward actions — a commit, a push, a pull request —
which your permissions and you decide. The test-suite runner is exempt, since it runs the
project's own check commands as the project spells them. A denied command shows as "Denied by
preToolUse hook" and the agent continues without it.

## Models and cost

**Maister's defaults.** Pick the session's model with `/model` before you start: most agents
run on it. The clerical agents (the project analyzer, the task classifier, the test-suite runner
and the agent that draws a page on request) and the built-in `explore` agent maister starts run on
`claude-haiku-5.5` at high reasoning effort. The docs operator and the standards scans run on
`claude-sonnet-5.5`. Each task group of an implementation runs on
the tier its plan gives it, up to `standard`: `claude-haiku-5.5` at high effort for `light`, and
`claude-sonnet-5.5` for `standard`, for `deep` and for a group with no tier. The three
verification reviewers and the specification auditor run on `claude-sonnet-5.5` too, where
Claude Code gives them its deep model. The fixes verification applies without asking run on the
session's model.

**Choose models per agent in `.maister/config.yml`.** Its `subagents` block gives each agent, each
workflow or each step a model and an effort for each host, and the workflow passes them on every
agent call. `/maister:init` writes maister's defaults there as a block you can edit,
appends it to a config that has none, and leaves an existing block alone; in a codebase of more
than 2,000 files it puts `explore` on `claude-sonnet-5.5` at high effort. The block governs the
agent calls maister makes; the explore agents Copilot's own plan mode starts are outside it. On
Copilot two things differ:

- **A `copilot` cell is a model id**, as `/model` lists them: `claude-sonnet-5.5`, not `sonnet`,
  or `inherit` for the session's model. For a Maister agent, `inherit` sends no model, and the
  agent runs on the session's. Copilot's built-in agents, such as `explore`, have a default model
  of their own, so for them the session passes its own model id on the call.
  Copilot accepts a short alias without a word and runs another model in its place, so the engine
  refuses an alias in a `copilot` cell, and the whole block with it, falling back to maister's
  defaults with a warning.
- **The effort travels as `reasoning_effort`.** Copilot takes it on each agent call but does not
  check the value, so the engine checks it: `low`, `medium`, `high`, `xhigh` or `max`, or
  `inherit` to send none. A tier's effort applies to every agent on it unless the agent's entry
  sets its own.

A pinned `model:` on an agent entry is Claude Code's alias; on Copilot that entry is passed over
and the next level answers, so pin through `tiers` or a preset when a project runs on both hosts.
An entry's `tier` may name one rung per host, as the reviewers' `{ claude: deep, copilot:
standard }` does; a map that leaves out `copilot` is passed over the same way. To run a reviewer
on `claude-opus-5.5`, give it `tier: { claude: deep, copilot: deep }` in `config.yml`.

**The planner's tiers.** The implementation plan gives each task group a tier (`light`,
`standard` or `deep`). With `task-group-implementer: { choose: by-plan-tier }`, the default,
each group runs on the cheapest model allowed for its tier, under a `ceiling` that may name one
rung per host, a failed group is retried once a tier up, and a `budget`, which maister does not
set, caps how many groups a run may send to a tier before it asks you. Maister's own ceiling is `{ claude: deep, copilot: standard
}`; to let deep groups reach Opus on Copilot, set `copilot: deep` in the implementer's
`ceiling` in `config.yml`, and add a `budget` such as `{ deep: 3 }` to cap how many groups a run
sends there.

**Copilot's built-in `explore` agent** runs the codebase analysis at the start of a development,
performance or migration run. It takes a model per call like any agent: raise `Explore`'s entry
(a preset, or a tier) when its findings look thin.

**Cost.** Copilot bills each request by the model's multiplier, and a full workflow makes many
requests across many subagents. Claude Opus 5.5 counts as 15 requests each: a `copilot` cell
naming it warns unless it carries `premium: true`, so a project spends at that rate on purpose.
The `deep` tier is Opus, but by default no task group reaches it on Copilot, and an agent you
put on it costs 15 requests a call; the block `init` writes carries `premium: true` on that cell. Check the multipliers in `/model` before you start a long workflow on a premium model, and keep
the `deep` tier for the groups that need it, with a `budget`.

## Differences from Claude Code

- **Web search depends on your account.** Research can search the web only once GitHub has
  enabled search for your account; until then it reads pages at addresses it knows. See
  [Research and the web](#research-and-the-web).
- **No reminder after compaction.** On Claude Code, a reminder after a compacted context points
  the model back at the run's state. Copilot has no such moment. If a workflow loses its place
  after `/compact`, run the workflow's command again with the task folder, as in
  [Resuming](#resuming).
- **Plan mode.** `quick-plan` and `quick-bugfix` draft their plan without editing anything, then ask
  you to approve it before any change. They do not switch Copilot into plan mode. If you want
  Copilot itself to block edits while planning, enter `/plan` first.
- **Browser steps use `playwright-cli`.** Maister ships no browser server. The agents behind the
  browser checks and the user guide's screenshots have fixed tool lists, so a browser MCP server
  you add to Copilot does not reach them; they drive a browser through the shell with
  `playwright-cli` (`npm install -g @playwright/cli`). Without it, the run says so where it would
  offer those steps and carries on without them.
- **Subagents do not start subagents.** Copilot runs each level of subagents under a session of its
  own, so Maister's agents here are given no agent tool. Implementation and verification keep
  their loops in your session, starting each implementer and reviewer themselves, where Claude Code
  hands each loop to one runner subagent.
- **Missing folders.** Copilot's file tool does not create a missing parent folder. Maister's agents
  create a folder before writing into it.
- **The guard is a plugin hook.** Copilot loads it from the plugin and runs it with Node, so it
  needs no setup.
- **Commit messages may carry a Copilot trailer.** Copilot's own instructions ask the model to end
  a commit message with a `Co-authored-by: Copilot` line, so the commit message a run proposes may
  carry one, although Maister adds no attribution unless you or your project ask for it. Delete the line
  from the proposed message before you commit, or ask the session to leave it out.
- **`MAISTER_PLUGIN_ROOT` is optional.** Copilot tells each skill where it lives, and the scripts
  find the plugin from their own location. Set the variable only if a model keeps guessing the
  plugin's folder wrong, pointing it at the folder that holds `.claude-plugin/plugin.json`
  (`copilot plugin list` shows where the plugin is installed).

## Extending

Everything in [Extending maister](extending.md) works the same on Copilot, with the commands
renamed:

- an **overlay**, `.maister/workflows/<builtin>.overlay.yml`, adds steps to a built-in workflow or
  turns some off, and applies whenever that workflow runs;
- an **eject** is your own copy of a built-in at `.maister/workflows/<name>.yml`, which replaces
  the shipped one for your project and no longer follows the plugin's updates to it;
- a **custom workflow** is your own definition in `.maister/workflows/`;
- `/maister:workflow-author` interviews you and writes a new workflow or an overlay, checks
  it, and previews its steps;
- `/maister:run <name>` starts a workflow by name, `/maister:run --list` lists the
  project's own, and `/maister:run <name> --check` validates one without starting it.

## Troubleshooting

**"Failed to load 1 skill" at startup.** A skill's description could not be read. Update to the
latest version (`copilot plugin update maister@<marketplace>`). `copilot skill list` shows which skill failed.

**"Path does not exist" or "Parent directory does not exist", again and again.** The model is
guessing a path wrong, or writing into a folder that is not there yet. A few of these are normal and
the agent recovers. If a step loops on one, answer with the right path, or tell it to create the
folder first. When the guesses come from the codebase analysis, give `explore` a stronger model in
`/subagents`.

**"Permission denied and could not request permission from user".** A subagent needed something
your settings do not allow, and subagents cannot ask. Approve `node` for the session, or the
command shape it needed; for a local checkout, add its folder with `--add-dir`. See
[Subagents cannot ask](#subagents-cannot-ask).

**"Command blocked: contains dangerous shell expansion patterns"** (or a similar "Command
blocked"). Copilot's shell validator refused the command shape. The agent normally tries another
way; nothing needs changing on your side.

**"Denied by preToolUse hook".** The destructive-command guard stopped a subagent's destructive
command. That is intended.

**A command is unknown, or a workflow is missing.** Check what loaded:

- `copilot plugin list` shows installed plugins and where they live; `maister` should be
  there and enabled;
- `copilot skill list` shows the skills each plugin loaded, and any that failed;
- inside a session, `/skills` shows the session's own view.

Type commands with the plugin name, `/maister:<name>`. If you loaded a checkout with
`--add-dir` alone, add `--plugin-dir`: `--add-dir` loads no plugin.
