# Maister on opencode

Maister ships a build for opencode under the same name as the Claude Code plugin, `maister`. It has
the same workflows, agents and engine, renamed into opencode's vocabulary. This guide is for someone
who already knows opencode and is new to Maister: how to install it, run a workflow and answer its
questions. What each workflow does phase by phase is in [Workflow Details](workflows.md); this guide
covers what is different on opencode.

## Install

### Requirements

- **opencode 2.4.4 or newer.** On an older opencode no workflow runs: every `/maister:` command
  says which version it needs (see [Troubleshooting](#troubleshooting)).
- **Node.js 20 or newer.** Every workflow runs on the workflow engine, which needs it. Without
  Node, a workflow stops before it creates a task folder and says why. The plugin's hooks run on
  Node too.

### From the branch

The stable channel:

```bash
opencode plugin add 'github:SkillPanel/maister#dist/stable::path:opencode'
```

The beta channel:

```bash
opencode plugin add 'github:SkillPanel/maister#dist/beta::path:opencode'
```

Keep the quotes, which stop your shell reading the `#`. There is no marketplace file for opencode:
the specifier names the branch the build is published on and the folder inside it. Install one
channel only. To switch, remove the other first.

### Updating

A plugin installed from a branch updates itself when opencode checks for plugin updates. Then start
a new session, so the session's instructions match the new files.

## First run

Open opencode in your project and type:

```
/maister:init
```

`init` reads the codebase and asks you a handful of questions:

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
- `AGENTS.md`: a section pointing the session at `.maister/docs/`, added to the file if it already
  exists. The section names `.maister/docs/INDEX.md` in a plain line and tells the session to read
  it before it works.

Commit them, so the rest of the team shares them. Run `init` again to refresh the docs later; it
offers to keep your edits.

## Running workflows

Maister's commands are typed as on Claude Code, with the task after them:

```
/maister:development Add rate limiting to the login endpoint
```

The plugin registers every skill, and a `/maister:<name>` command for each skill a person starts
and for each command Maister ships.

`/maister:work` followed by a task reads the task, picks the workflow that fits and starts it. Use
it when you are not sure which one you need. The workflows and every other command are described in
[Workflow Details](workflows.md) and [Commands](commands.md).

Some skills are internal to the workflows: the workflow engine, the orchestrator framework, the
codebase analyzer, the docs manager, the implementation plan executor and the implementation
verifier. Never start one yourself; the workflows start them.

**Run workflows in the terminal interface.** `opencode run` cancels every question a workflow asks,
so a workflow started there stops at its first question. Start `opencode` and type the command in
the session.

### Where the work goes

Each workflow run gets its own task folder:

```
.maister/tasks/<workflow>/<YYYY-MM-DD-task-name>/
```

It holds the run's state (`orchestrator-state.yml`), the analysis, specification, plan, work log
and reports, many of them with an HTML page Maister draws beside them, which you can open in a
browser. The run's dashboard is one of those pages. Nothing a workflow writes about its own
progress lands outside that folder; the code changes land in your project as usual.

### Agents and waves

A workflow's agents run as subagents that the session dispatches by path, so each one reads its
definition and acts as that agent. A run on opencode records delegation as `inline`: the
implementation and verification loops run in your session, not in a subagent of their own. Each
subagent's reply arrives as a later message, so a wave of agents wakes the session once per reply.

### Resuming

A run survives the session. To continue it, in the same session or a new one, pass its task folder
to the workflow:

```
/maister:development .maister/tasks/development/2026-10-20-rate-limiting
```

The run picks up at the first step it has not finished and asks only what is still open.

## Answering questions

A workflow stops to ask you things: to confirm what it found, to choose between options, and at the
end of each phase to approve the result before it moves on.

### The question form

Questions arrive in opencode's `question` form: a header, the question and a list of options, each
with a description, the recommended one first and marked *(Recommended)*. Pick one, or type your own
answer, which the form always offers; use it to send a phase back with a correction.

### Typed answers

A question you dismiss, send back empty or leave as "Unanswered" is not an answer, and a checkpoint
it was meant for stays open. Maister asks it again as typed text in the session: type the option's
name or number, or your own words, as your next message, and the workflow carries on from it.

### What a question can hold

- A question has a short header, so a workflow keeps its labels brief.
- No previews beside an option: a sketch, where one helps, sits in the option's description.
- `opencode run` cannot answer questions at all; see [Running workflows](#running-workflows).

## The destructive-command guard

The plugin ships a hook that blocks a subagent's `git stash` (apart from `git stash list` and
`git stash show`), `git reset --hard`, a `git checkout` or `git restore` of files, a forced
checkout or switch, `git clean`, `git push --force` and `rm -rf` (switching to or creating a
branch goes through), so an implementer working in parallel with others cannot throw away work. It judges
subagents only, and only commands that lose data. It is not a guard on the main session, whose
commands are left to your permission settings, and not on outward actions — a commit, a push, a
pull request — which your settings and you decide. A blocked command comes back to the agent with
the reason, and the agent continues without it.

On opencode the guard covers every subagent, the test-suite runner included, with no exemption. So
a project check command that holds one of those phrases, for example a test script that runs
`git clean`, cannot run inside a verification on opencode. Run it yourself, or change the script.

The guard needs Node. Without it, the guard blocks every subagent shell call and the reason names
Node.

## Models and cost

Pick the session's model before you start: every agent runs on it. Maister's own defaults on
opencode name no model, so each agent takes the session's.

The `subagents` block of `.maister/config.yml` chooses models per agent, per workflow and per step
for each host, as [Configuration](configuration.md#subagent-models) describes. An `opencode` cell
is one of:

- `inherit`, the default: the agent runs on the session's model;
- `provider/model`, as opencode names a model, such as `openrouter/qwen3-coder`;
- `provider/model#variant`, with a variant of that model, such as `openrouter/qwen3-coder#high`.

The variant is the only effort opencode takes: there is no effort field on a call. A Claude Code
alias such as `sonnet` and a bare model id are refused.

## Differences from Claude Code

- **A plugin module, not a marketplace.** opencode installs Maister from a branch with
  `opencode plugin add`, and the plugin's module registers its skills, commands and hooks.
- **Agents run as general subagents.** opencode has no registered agent types for a plugin, so each
  of Maister's agents is a subagent told to read its definition, dispatched through the `subagent`
  tool.
- **The loops run in your session.** Implementation and verification do not run in a subagent of
  their own; see [Agents and waves](#agents-and-waves).
- **The guard covers every subagent.** See [The destructive-command guard](#the-destructive-command-guard).
- **Smaller questions.** One form per call and no previews. A question where you may pick several
  is one question that takes several picks.
- **`opencode run` cannot ask questions.** A workflow stops at its first question there. Run
  workflows in the terminal interface.
- **No effort field.** A model cell's `#variant` is the only effort.
- **No reminder after compaction.** On Claude Code, a reminder after a compacted context points
  the model back at the run's state. opencode has no such moment. If a workflow loses its place
  after a compaction, run the workflow again with its task folder, as in [Resuming](#resuming).
- **No edition check and no status display beside the session.** Claude Code draws the run's
  progress beside the session; opencode has no such display. The run's HTML dashboard in its task
  folder works the same.
- **No `@` import of the docs index.** `AGENTS.md` names `.maister/docs/INDEX.md` in a plain line
  instead, which the session follows.

## Extending

Everything in [Extending maister](extending.md) works the same on opencode, with each command typed
as `/maister:<name>`: `/maister:workflow-author` writes and checks a workflow or an overlay, and
`/maister:run` followed by a workflow's name starts it.

## Troubleshooting

**"Maister needs opencode 2.4.4 or newer; this is opencode <version>."** On an older opencode the
plugin registers no skill and no hook: each `/maister:` command is still listed, with this line as
its description, and running one gives this message instead of starting a workflow. Update
opencode, then start a new session.

**No Maister command in the list right after installing.** opencode installs a plugin in the
background the first time it starts with it. Start a new session; if the commands are still
missing, run `opencode --version` and check the version above.

**Your own skills load into the project.** opencode reads `.claude/skills`. A project inside
your home folder gets the skills in your home's `.claude/skills` loaded too, which can blur which
skills a workflow sees. Keep the project outside the
home folder, or move those skills.

**A workflow stops at its first question.** It was started with `opencode run`, which cancels every
question. Start `opencode` and run the workflow in the terminal interface.

**A command is blocked and the reason names Node.** The guard could not find Node, so it blocks a
subagent's shell calls rather than let one through unchecked. Install Node.js 20 or newer, check it
with `node --version` in the shell you start opencode from, and start a new session.

**A subagent's command was blocked.** The destructive-command guard stopped a command that loses
data. That is intended.

**Windows.** The plugin has not been tried live in opencode on Windows. Its unit tests run on
Windows in CI, which covers the build, the hooks and the module, but not a whole session.

**An update did not arrive.** A branch install updates itself when opencode checks for plugin
updates. Check that the plugin was added with `#dist/stable` or `#dist/beta`, then start a new
session.
