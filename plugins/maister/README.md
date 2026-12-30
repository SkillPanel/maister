# Maister

Structured, standards-aware development workflows for Claude Code. Describe what you want to build, and Maister guides it from requirements through specification, planning, and implementation to verification, applying your project's coding standards at every step.

## Getting Started

1. Initialize your project. This scans the codebase and creates `.maister/docs/` with the standards and project docs it detects, and `.maister/config.yml` with the project's settings:

   ```bash
   /maister:init
   ```

2. Start a workflow:

   ```bash
   /maister:development Add user profile page with avatar upload
   ```

   Given no description, `/maister:development`, `/maister:research`, `/maister:performance`, `/maister:migration` and `/maister:product-design` take the task from your conversation. `/maister:work` asks what to work on, and `/maister:mockup-studio` needs a note for its turn.

Workflows pause at checkpoints for your decisions and save their state in the task folder under `.maister/tasks/`. To resume one, pass its task folder to the same command, for example `/maister:development .maister/tasks/development/2026-01-12-profile-page`; the run picks up from its saved state. Task folders created by Maister 2.x are not resumed.

## Commands

| Command | Use When |
|---------|----------|
| `/maister:work` | Single entry point: classifies the task and routes to the right workflow |
| `/maister:development` | Features, bug fixes, enhancements, refactors |
| `/maister:research` | Research with synthesis and solution design |
| `/maister:performance` | Finding and fixing performance bottlenecks |
| `/maister:migration` | Changing technologies, platforms, or architecture patterns |
| `/maister:second-check` | Checking a finished run's change again, after a missing package was installed or a fault fixed by hand |
| `/maister:product-design` | Turning a fuzzy idea into a product brief and prototypes |
| `/maister:run` | Starting or resuming a workflow by name, including ones your project defines |
| `/maister:workflow-author` | Writing your project's own workflows or overlays of a built-in one |
| `/maister:quick-plan` | A plan with standards awareness before coding |
| `/maister:quick-dev` | Implementing directly with standards applied |
| `/maister:quick-bugfix` | TDD-driven bug fix: failing test, fix, verify |
| `/maister:quick-design` | Settling one small design question and keeping a one-page decision record |
| `/maister:update-branch` | Bringing the branch up to date with its default branch, and keeping an unfinished run's review to its own work |
| `/maister:mockup-studio` | UI mockups bound to your project's design language, one version per turn; `--ground` keeps the grounding pack current |
| `/maister:init` | Setting up Maister in a project |
| `/maister:standards-update` | Adding or changing standards, or recording project knowledge (a decision, a fact about the system), from conversation context or the candidates a finished run left |
| `/maister:standards-discover` | Re-scanning the project for standards |
| `/maister:reviews-spec` | Checking that a change obeys its spec, clarifications and decisions |
| `/maister:reviews-code-risk` | What can break, leak or fall over where the project runs |
| `/maister:reviews-simplicity` | Checking for complexity the project does not need |
| `/maister:reviews-spec-audit` | Auditing a specification before implementation |

## Requirements

- **Node.js 20 or newer** is required. Every workflow runs on the workflow engine, which needs it; without Node.js, a workflow command stops before it creates a task folder and says why. The plugin's hooks run on it too.
- **A browser tool is your choice.** The plugin ships none. The optional browser steps of the development workflow — browser checks and user documentation with screenshots, which the run offers you during verification — and looking at the HTML mockups use whichever one your session has, in this order of preference: `playwright-cli`, a Playwright MCP server you configured, Claude in Chrome, or the built-in browser of the Claude desktop app. Without one, a workflow says so where it would offer a browser step and carries on: browser checks off, user documentation without screenshots, mockups as ASCII or a gallery file you open yourself.

## Hooks

The plugin registers four hooks, each a Node script with no dependencies. None of them sends data anywhere:

- **SessionStart**: injects a short reminder to run `/maister:*` commands through their skill and to ask at every workflow checkpoint.
- **SessionStart (after compaction)**: when the project has `.maister/tasks/`, reminds Claude to re-read the active workflow's `orchestrator-state.yml` so a long workflow resumes at the right step.
- **SessionStart (channel check)**: warns when more than one Maister channel is enabled at once, for example the stable (`maister@maister-plugins`), beta (`maister@maister-plugins-beta`) and 2.x (`maister@maister-plugins-2x`) installs. The warning names each enabled install and the command that disables it, and workflows do not start or resume until only one is enabled and Claude Code has been restarted. It reads local settings only: the settings files, and the file or JSON `MAISTER_SESSION_SETTINGS` names when a session is started with `--settings` (see [Sessions started with `--settings`](#sessions-started-with---settings)).
- **PreToolUse (Bash)**: blocks destructive commands (`git stash`, `git reset --hard`, a `git checkout` or `git restore` of files, a forced checkout or switch, `git clean`, `git push --force`, `rm -rf`) from subagents; switching to or creating a branch, and `git restore --staged`, go through. It judges subagents only, and only commands that lose data: your own commands in the main session, and outward actions such as a commit, a push or a pull request, are left to Claude Code's permission system and to you.

### Sessions started with `--settings`

Claude Code doesn't tell a hook or a script what a session's `--settings` holds, so the channel check can't see a channel that `--settings` turns off. When a tool or script starts sessions with `--settings`, it sets `MAISTER_SESSION_SETTINGS` in the session's environment to the same value: an absolute path to the settings file, or the inline JSON. The check then reads that layer where Claude Code ranks `--settings`: above user, project and local settings, below managed settings. A value it can't read or parse is ignored, and the settings files decide.

```bash
MAISTER_SESSION_SETTINGS=/path/to/session-settings.json claude --settings /path/to/session-settings.json
```

## Learn More

Full documentation, workflow details, and the command reference: https://github.com/SkillPanel/maister
