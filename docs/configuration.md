# Configuration

For people who want to tune how Maister runs in their project: the `.maister/config.yml` keys,
where a run's files go, which models the subagents use, what the reviewers check, and which
browser tool a run uses.

Everything here is optional. A project with no `.maister/config.yml` runs on the defaults below.

## The `.maister/` folder

`/maister:init` creates `.maister/` at the project root. Runs add to it.

```
.maister/
├── config.yml          # Project settings (below)
├── docs/               # Standards and project documents
│   ├── INDEX.md        #   The map every run reads; refreshed for you, never edited by hand
│   ├── standards/      #   Coding standards, one folder per group
│   ├── project/        #   Vision, roadmap, tech stack, architecture, and any doc you add
│   └── design-context/ #   The grounding pack mockups are drawn from, when you build one
├── standard-candidates/ # Lessons runs handed over, one file each; commit it with the standards
├── workflows/          # Workflows your project defines, overlays and ejects of the built-ins
├── tasks/              # One folder per run (Task directories, below)
└── display/            # What the terminal draws beside a session; ignored by git
```

- Standards and project documents, and the standard candidates: [Standards](standards.md).
- The grounding pack: [Mockups](mockups.md).
- `.maister/workflows/`: [Extending maister](extending.md).

## `.maister/config.yml`

`/maister:init` writes the file. If you already have one, init adds the `subagents` and `project`
blocks when they are missing and leaves everything else as it is; run init again later to be offered
any other key that is missing. Five keys are read:

| Key | Type | Default | Effect |
|---|---|---|---|
| `html_output` | `true` or `false` | `true` | With `false`, runs write no dashboard (`dashboard.html`, `dashboard.js`, `dashboard-data.js`), open nothing in a browser, and Maister draws no page for a document and no step writes an explainer page. The Markdown documents and the run's state file are written either way. |
| `mockup_format` | `html` or `ascii` | `html` | How UI mockups are drawn when a run makes them: HTML pages you browse in the mockup shell, or ASCII in the terminal, which needs no browser. A written scope is chosen per turn, never here. Details: [Mockups](mockups.md). |
| `subagents` | map | Maister's own table | Which model and effort each subagent runs on, per host. See [Subagent models](#subagent-models). |
| `project` | map | none | What the project is, so the reviewers check what applies to it. See [The project profile](#the-project-profile). |
| `workflows` | map | none | Per workflow, which of its documents Maister draws a page for and which of its approvals are taken without asking. See [Turning off a workflow's pages and approvals](#turning-off-a-workflows-pages-and-approvals). |

A run reads the file when it starts and keeps what it read. An edit applies to the next run, never
to one already under way, including one you resume.

A minimal file:

```yaml
html_output: true
mockup_format: html
```

`/maister:run <workflow> --check` validates the `subagents`, `project` and `workflows` keys along
with the workflow, and starts nothing.

## Task directories

Every run gets its own folder:

```
.maister/tasks/<type>/<YYYY-MM-DD-task-name>/
```

`<type>` is the workflow's name, except for migration, which uses `migrations/`. The name is the
date the run started plus a few words from the task; when that folder exists, `-2`, `-3` and so on
are added.

```
.maister/tasks/
├── development/
├── performance/
├── migrations/
├── research/
├── product-design/
├── mockup-studio/   # Standalone mockup runs
├── design/          # /maister:quick-design: decision.md, and decision-areas.json and mockups/ when sketches are made; no state or dashboard
└── <name>/          # A workflow your project defines, started with /maister:run <name>
```

Every run folder holds:

| File | What it is |
|---|---|
| `orchestrator-state.yml` | The run's state. Resuming reads it. Never edit it by hand. |
| `dashboard.html` | The run's dashboard. Open it in a browser. |
| `dashboard.js` | The dashboard's script, beside the page. Copied in when the run starts and again when an unfinished run resumes. |
| `dashboard-data.js` | The data the dashboard draws, rewritten after every change. |
| `display/` | Files the terminal draws from; ignored by git. |

The dashboard files are left out when `html_output` is `false`. Open `dashboard.html` from the run
folder: the script and the data are read from beside it.

What sits beside them depends on the workflow. Some files appear only when the step that writes
them runs.

| Workflow | Folders and main files |
|---|---|
| development | `analysis/`: codebase analysis, clarifications, gap analysis, requirements; `research-context/`, `design-context/`, `architecture-context/` and `work-context/` when you pass a research task, a design, an architecture or a context pack; the UI mockups in `design-context/`. `implementation/`: `spec.md`, `spec-explainer.html` (with `html_output` on), `implementation-plan.md`, `work-log.md`, the failing-test and passing-test records for a bug fix. `verification/`: the specification audit, `implementation-verification.md`, the review reports, the browser check reports and `screenshots/`, and `change-explainer.html` (with `html_output` on). `documentation/`: `user-guide.md` and its `screenshots/`. At the root: `commit-message.txt` and `standard-candidates.json`. |
| performance | `analysis/`: codebase analysis, `performance-analysis.md`, requirements, `user-profiling-data/` for files you add. `implementation/`: spec, plan, work log. `verification/`: the specification audit, `implementation-verification.md` and `performance-explainer.html` (with `html_output` on). At the root: `standard-candidates.json`. |
| migration | `analysis/`: current state, target state plan, requirements, `rollback-plan.md`. `implementation/`: spec, plan, work log. `verification/`: `implementation-verification.md`, `compatibility-test-results.md`. `documentation/migration-guide.md` with `--user-docs`. At the root: `standard-candidates.json`. |
| research | `planning/`: research brief, plan, sources. `analysis/`: `findings/`, `synthesis.md`, `work-context/` when you pass a context pack. `outputs/`: `research-report.md`, `research-explainer.html` (with `html_output` on), and with brainstorming or a design `solution-exploration.md`, `high-level-design.md`, `decision-log.md`. |
| product-design | `context/research-context/` when you name a research task. `analysis/`: `scope.md`, `explore/`, problem statement, personas, alternatives, design decisions, the feature specification when you ask for one, `work-context/` when you pass a context pack, and `mockups/` with every version under `mockups/versions/`. `outputs/`: `product-brief.md`, `delivery-scope.yml` and `product-explainer.html` (with `html_output` on). |
| mockup-studio | The run's state and `turn-result.json`; the mockups under `analysis/mockups/versions/vNNN/`, or under the folder you name. See [Mockups](mockups.md). |

With `html_output` on, Maister draws an `.html` page beside the main documents' `.md`, for reading,
after every change to the run: the specification, the plan and the verification report in development, performance and
migration, and the browser check reports in development; the research report, the solution
exploration, the design and the decision log in research; the alternatives, the design decisions,
the specification and the brief in product design. Some steps also write an explainer, one page
that answers one question from several documents: the research explainer, the specification and
change explainers in development, the performance explainer, and the product explainer in product
design. A drawn page reads in full with no script. With scripts on, one bar leads between a run's
pages: the run's title, a link to the dashboard and a "Pages" menu; the dashboard itself needs
scripts. A model writes only the explainers, and Maister
fills the bar and the styles into them. The `workflows` key can turn the drawn pages and the
explainers off for one workflow; see the next section.

## Turning off a workflow's pages and approvals

The `workflows` key changes a workflow, built-in or your own, without a custom workflow or an
overlay. Each entry is keyed by the workflow's name:

```yaml
workflows:
  development:
    html_companions:
      planning: []                     # no HTML page for the implementation plan
    explainers:
      spec-audit: false                # no specification explainer
    auto_continue: [planning-approval] # take the gate's continue option without asking
    ask: [implementation-approval]     # ask a gate the workflow continues by itself
```

- **`html_companions`** says which documents of a step Maister draws an HTML page for. It works
  like the `html_companions` block of a workflow definition: a step's list of document names
  replaces the workflow's own, and an empty list means no page. Its document stays a Markdown
  file, and Maister draws no page for it. The step and document
  names of each built-in workflow are in the [Built-in workflow reference](workflow-reference.md).
- **`explainers`** turns an explainer page off for one step: the step's name, then `false`. The
  run skips that page and lists it as not produced, with the reason, and the other explainers stay
  on. `true`, the default, keeps a page on. Keyed by step because one workflow can write two
  explainers for two different moments: development writes one at `spec-audit`, once the audit
  has finished with the specification, and one at `finalization`, performance at `finalization`,
  product design at `brief`, research at `research-foundation`. An overlay that disables
  development's `spec-audit` drops the specification explainer with it. A step that writes no explainer, a gate, or a value other than `true` or
  `false` is a warning, and the entry is ignored.
- **`auto_continue`** lists approvals (gates) the run takes without asking. At a listed gate the
  run takes its continue option, records it as decided by the project's config (`by: config`), and
  goes on. A gate with several continue options may be listed too: the run takes the one the step
  before it recommends, and only when nothing is open. When no step recommends one, the gate is asked.
- **`ask`** lists approvals the workflow takes by itself that you want asked every time. Development
  takes its implementation approval by itself when the implementation ended clean (see below);
  `ask: [implementation-approval]` asks it on every run. A gate the workflow does not take by
  itself is a warning, except product design's scope checkpoint listed under
  `workflows.product-design.ask`, which draws no warning in a terminal run either. A gate listed
  under both `auto_continue` and `ask` is asked.

**Which gates may be listed.** A gate with a continue option, one or several; a gate with several is
taken only as the `auto_continue` bullet above says. A gate whose continue records a mark, such as
product design's direction checkpoint, and a gate the workflow always asks, such as its brief
checkpoint, are not taken for you. Each of those, a gate the workflow doesn't have and a step that
isn't a gate prints a warning, and the gate is asked as usual.

**When a listed gate is still asked.** The run asks as usual, and says why in one line, when:

- the step before the gate recommends revising or stopping, or leaves the choice to you;
- the step before the gate recorded a risk that calls for stopping, or left a risk open;
- the step before the gate took an answer by default, with nobody there to ask;
- the gate has several continue options and the step before it recommends none of them;
- a choice made earlier in the run is waiting for your approval.

The project's config never stands in for you on any of those. Questions asked inside a step, such as a scope choice or what to do about a finding, are still
asked. `auto_continue` covers gates only.

**What you see.** In the session, one line instead of the question, for example "Implementation
plan approved by the project's config". On the dashboard, the same line on that gate's phase, with
a *Project config* tag on the decision. A key document whose page is turned off, or an explainer
turned off, has no page to open: the dashboard lists the document under its phase, and under
"Documents" as a file with no page.

**Under every driver.** A run driven from another tool takes a listed gate the same way, and
records it the same way, as a decision by the project's config.

**Approvals a workflow takes by itself.** Development's implementation approval is taken without
asking when the implementation ended clean: the same checks as above all pass, and every step of
the implementation plan is done, none skipped. It is recorded as decided by the workflow's default
(`by: workflow`), with the line "Implementation approved: it ended clean", shown on the dashboard
with a *Workflow default* tag; under a driver no request is sent for it. Otherwise it is asked as
usual, with one line saying why. `ask: [implementation-approval]` under `workflows.development`
asks it every time.

**Product design's scope.** The scope checkpoint of product design is taken by itself under a driver
when nothing is open: no open risk or assumption, nothing defaulted or held, and the step before it
recommends the continue. The run records it as decided by the workflow (`by: workflow`) and says so
in one line. In a terminal it is taken only when `workflows.product-design.auto_continue` lists it,
recorded as decided by the project's config. Listing it under `workflows.product-design.ask` keeps it
asked under a driver. The direction and brief checkpoints are never taken by themselves, under a
driver or in a terminal.

**When it takes effect.** A run reads the block when it starts and keeps it, so an edit applies to
the next run, never to one under way or one you resume. A bad entry, such as an unknown workflow,
step or gate, or an explainer entry for a step that writes none, is
a warning naming the file and the key. The entry
is ignored, and the run still starts. `/maister:run <workflow> --check` and
`/maister:workflow-author check` show the warnings without starting anything.

## Subagent models

Most of a run's work is done by subagents. The `subagents` key says which model and effort each
one runs on, on Claude Code, on GitHub Copilot CLI, on Codex, on the Antigravity CLI, on opencode and on the experimental oh-my-pi build. opencode takes a model per call and no effort field, so there the model cell can carry a variant; oh-my-pi takes no effort field either, and a model per call only where the session allows one.

### The defaults

| Agents | Claude Code | Copilot CLI | Codex | Antigravity CLI | opencode |
|---|---|---|---|---|---|
| The clerical agents (project analysis, task classification, the test-suite runner, the agent that draws a page on request, the question reader) and the codebase scouts Maister starts (`Explore`) | `light` tier: a lightweight model on high effort | `light` | `light` | `light` | `inherit` |
| The docs operator and the standards scanner | your session's model | `standard` | your session's model | your session's model | `inherit` |
| The three reviewers and the specification audit | `deep` | `standard` | `deep` | `deep` | `inherit` |
| Implementers | the tier the plan gives each task group, up to `deep` | the same, up to `standard` | the same, up to `deep` | the same, up to `deep` | the same, on your session's model |
| The fixes the verification fix loop makes, and the implementation and verification runners | your session's model | your session's model | your session's model | your session's model | `inherit` |
| Every other agent | your session's model | your session's model | your session's model | your session's model | `inherit` |

Copilot bills its deep model at 15 times the standard rate, which is why the reviewers and
implementers stop at `standard` there. On Codex the tiers are `gpt-6-luna` (`light`),
`gpt-6.2-sol` (`standard`) and `gpt-6.2-astra` (`deep`). On the Antigravity CLI they are the tier
words `flash_lite` (`light`), `flash` (`standard`) and `pro` (`deep`), and no agent call carries an
effort. No tier names an opencode model: every opencode cell is `inherit` until you set one. The same holds on oh-my-pi: every `omp` cell is `inherit` until you set one, so every agent there runs on your session's model.

`/maister:init` writes these defaults into `.maister/config.yml` as a `subagents` block you can
edit. It adds the block to a file that has none and leaves an existing block alone. In a codebase
of more than 2,000 files it puts `Explore` on `standard`, still on high effort, and says so in its
summary. The block covers the agent calls Maister makes; the agents your host's own plan mode
starts are outside it.

### The block

```yaml
subagents:
  tiers:
    light:    { claude: haiku,  copilot: claude-haiku-5.5,  codex: gpt-6-luna,    agy: flash_lite, opencode: inherit, effort: high }
    standard: { claude: sonnet, copilot: claude-sonnet-5.5, codex: gpt-6.2-sol,   agy: flash,      opencode: inherit }
    deep:     { claude: opus,   copilot: claude-opus-5.5,   codex: gpt-6.2-astra, agy: pro,        opencode: inherit, premium: true }
  agents:
    Explore: { tier: light }
    spec-conformance-review: { tier: { claude: deep, copilot: standard, codex: deep, agy: deep } }
    task-group-implementer:
      choose: by-plan-tier
      allowed: [light, standard, deep]
      unassessed: standard
      ceiling: { claude: deep, copilot: standard, codex: deep, agy: deep }
      # budget: { deep: 3 }
  workflows:
    research:
      agents: { information-gatherer: { tier: standard } }
  # presets:
  #   scout: { claude: haiku, copilot: gpt-6-luna, codex: gpt-6-luna, agy: flash_lite, opencode: inherit, effort: low }
  # default: { tier: standard }
```

This is a shortened copy of what init writes; init's file lists every agent it assigns.

- **`tiers`** — the ladder: `light`, `standard` and `deep`, each with a model per host. A `claude`
  cell is `haiku`, `sonnet`, `opus` or `fable`. A `copilot` cell is a model id as Copilot's
  `/model` lists it; mark one billed above one request with `premium: true`. A `codex` cell is a
  model id as Codex's `/model` lists it, such as `gpt-6.2-sol`; a Claude Code alias there is
  refused. A rung the block gives no `codex` cell keeps Maister's own Codex model, and on Codex
  the effort travels on each agent call as `reasoning_effort`. An `agy` cell is a tier word,
  `flash_lite`, `flash` or `pro`, or `inherit`; the Antigravity CLI takes no effort, so a rung
  there carries none, and a Claude Code alias there is refused. An `opencode` cell is `inherit` (the default) or `provider/model` with an optional `#variant`, such as `openrouter/qwen3-coder#high`; the variant is the only effort opencode takes, and a Claude Code alias or a bare model id there is refused. An `omp` cell is `inherit` (the default) or `provider/model-id`, the model id slashes and all, with an optional `@upstream` and `:level`, such as `openrouter/anthropic/claude-sonnet-4.5` or `zai/glm-4.5-flash:high`; a Claude Code alias or a bare model id there is refused, and the model reaches the agent call only when omp's `task.perCallModel` setting allows a model per call. `inherit`, in a cell
  or as an entry's `model`, means your session's model: the agent call carries no model, and the
  agent runs on the session's. On Copilot, a call to one of Copilot's built-in agents, such as
  `explore`, carries the session's own model id instead, because a built-in agent called without
  a model runs on a default of its own. Only the project's `config.yml` can remap the ladder.
- **`agents`** — an entry per agent: a `tier`, a `preset`, or a `model` with an `effort`. A tier
  can differ by host: `{ claude: deep, copilot: standard, codex: deep }`. When a per-host tier leaves a host out,
  the entry is passed over there and the next entry or default answers.
- **`workflows`** — entries for one workflow, `workflows.<name>.agents`, or for one step of it,
  `workflows.<name>.nodes.<step>.agents`. The step names are listed in
  [Built-in workflow reference](workflow-reference.md).
- **`presets`** — named model and effort pairs to point entries at.
- **`default`** — the entry for every agent nobody names.
- **`effort`** — `low`, `medium`, `high`, `xhigh` or `max`; `inherit` sends none. A tier's effort
  applies to every agent on it unless the agent's entry sets its own. Remapping a tier's models
  keeps its effort unless you set one.

**Which entry wins.** The most specific entry naming an agent wins: a step's, then a workflow's,
then the project's `agents`, then Maister's own table. Any entry naming an agent beats every
`default`, so a `default` covers only the agents nobody names, and the clerical agents stay on the
light tier until you name them. An overlay or a profile of a workflow can carry the same block,
without `tiers` ([Extending maister](extending.md)).

### Implementers by plan tier

The implementation plan gives each task group a tier, with a one-line reason. With
`task-group-implementer: { choose: by-plan-tier }`, the default, each group runs on the model of its
tier, under the `ceiling`. A group the plan gives no tier runs on `unassessed` (`standard`). A
group that fails is retried once on the next tier up, never past the ceiling, before you are asked.

A `budget` caps how many groups of a run go to a tier: with `budget: { deep: 3 }` the run asks
before it sends a fourth group to `deep`. Maister sets no budget. The work log records the model
each group ran on, and the implementation summary gives the tally.

### When a change takes effect

A run copies the block into its state when it starts, so a resumed run keeps its models and an edit
applies to the next run. A block with an error is set aside whole, with a warning, and the defaults
apply; the run still starts. `/maister:run <workflow> --check` shows the warnings without starting
anything.

If your host refuses a model or an effort, for example an older release, the call is sent again
without that field and the run notes it once.

### Models handed in when a session starts

Whatever starts a session — a script, a CI job, a launcher — can say what the tiers mean for the
sessions it starts, whichever project they open. It sets the environment variable
`MAISTER_SUBAGENTS` before it starts Claude Code, Copilot CLI, Codex, the Antigravity CLI, opencode or oh-my-pi:

```sh
export MAISTER_SUBAGENTS='{
  "tiers":  { "standard": { "claude": "sonnet", "copilot": "claude-sonnet-5.5" } },
  "agents": { "Explore": { "tier": "light" } }
}'
```

The value is a JSON object with `tiers` and `agents`, written as in the block above, or the path
of a file that holds one. A relative path is read from the project's root.

- **It wins over the project.** Its `agents` entries beat the project's, an overlay's and a
  profile's. A tier it names uses its models, on Maister's own effort for that tier unless it
  sets one, and ignores the project's remap of that tier. A tier it leaves out stays as the
  project has it.
- **A run keeps the one it started with.** The run copies it into its state with where it came
  from and a fingerprint, the SHA-256 of the text or file that was read. A run resumed in a
  session with a different one, or with none, keeps its own and says so.
- **One with a mistake is set aside whole.** An unknown tier, a model the host cannot take or
  text that is not JSON gives a warning, the project's settings apply and the run still starts;
  its state records that the handed-in one was not applied. An agent nobody provides only warns.
  `/maister:run <workflow> --check` shows the warnings without starting anything.

With the variable unset, nothing changes.

## Implementation and verification in one subagent

Implementation runs in waves. Each wave starts the task groups that can run side by side, one
implementer subagent each, and every group that comes back is checked and recorded before the next
wave starts. Verification runs the tests and the project's other checks, three reviews, the merge
of their findings, the fixes made without asking and their re-checks, and the report.

Where your host lets a subagent start subagents of its own, the run hands each of these loops to
one subagent, the implementation runner and the verification runner, and your session makes one
call per pass instead of several per step. You are asked exactly the same questions either way:

- implementation: a group that failed again after moving up a tier, a group that skipped its test
  step, or a wave past a model budget you set;
- verification: a finding that needs your decision, a risky fix, or what to do once the automatic
  re-checks are spent.

**When the runners are used.** The run decides when it starts.

- **Claude Code**: used unless `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` is set to 1.
- **GitHub Copilot CLI**: never. Copilot runs each level of subagents under a session of its own,
  so no Maister agent there starts subagents, and both loops run in your session.
- **Codex**: always. Codex lets a subagent start subagents of its own one level down, which is
  what the runners need.
- **Antigravity CLI**: always. The CLI lets a subagent start subagents of its own, nested two
  levels below your session, which is what the runners need.
- **opencode**: never. The runners run in your session, and each agent is dispatched by path
  through opencode's subagent tool; every reply arrives as a later message, so a wave of agents
  wakes the session once per reply.
- **oh-my-pi**: never. omp lets a subagent start no subagent of its own by default
  (`task.maxRecursionDepth` 1), so both loops run in your session; each agent is one `task` call
  by its bare name, and `wait` collects its reply.

Where the runners cannot be used, or a runner finds it cannot start subagents, the loop runs in
your session as before. While verification runs, the status shows `nested` or `inline` to say
which. A run that stops part way through picks up from the plan, the work log and the files the
last pass left, whichever way it ran.

Some hosts start a subagent's own subagents in the background, so a runner may hand back before its
implementers are done. It then reports which groups are still running, and your session waits for
them instead of taking the loop over. A group is never given a second implementer while its first is
still running.

## What the reviewers check

Every verification pass runs the same three reviews:

- **Spec conformance** — does the code obey what the specification, the clarifications and your
  decisions say? It writes down the rules first, quoted (who may do what, what must never happen,
  ordering, what a failure must do), checks every operation the change adds against them, then each
  requirement and story, the work log's claims against the code and tests, and any document the
  change made false.
- **Code risk** — what can break, leak or fall over where your project runs: correctness, failure
  paths, security and resilience keyed to the project profile, how CI and the build run the change,
  operational hygiene where the project is operated, and the standards that govern the change.
- **Simplicity** — complexity the project does not need for its scale.

**What each reviewer is given.** One review brief, a small file of facts: the commit the run started
from, the files it changed (generated files such as lock files and data files such as fixtures are
marked, and skipped unless a finding turns on them), the test result, the result of every other check
the project runs (lint, format, typecheck, build), the paths of the run's documents and the project
profile. Nobody writes a reviewer a prompt for your change: each reads the specification, the plan
and the work log and decides where to look. Code risk reads freely (diffs, callers, history, CI and
build files); spec conformance and simplicity read the changed files and only what a finding turns
on.

Every review covers only what the run changed. A defect found outside the change counts only when it
is critical, and a deviation you decided on is not reported as a defect. Code risk takes the
standards the run says it applied, together with those it judges relevant from your
`.maister/docs/INDEX.md`, and reports each rule the code breaks.

**What gets fixed.** Critical and warning findings are fixed without asking when the fix is safe.
Info findings are listed in the report and fixed only when you choose them. How the fix loop asks
you is in [Getting started](getting-started.md).

The same three reviews run on their own with `/maister:reviews-spec`,
`/maister:reviews-code-risk` and `/maister:reviews-simplicity` ([Commands](commands.md)).

## The project profile

The reviews check what applies to your project, not a fixed web-service checklist. A CLI or a plugin
is not asked for a health endpoint, rate limiting or CORS, and a project with no database is not
asked for down-migrations or connection pooling. What the project is comes from the `project:` key:

```yaml
project:
  kind: cli                  # web-app | service | daemon | cli | library | plugin | desktop | mobile | data-pipeline | infra
  runtime: "node 20"         # the language and its version, free text
  deploy: package-registry   # none | local | container | kubernetes | serverless | package-registry | app-store
  exposure: local            # local | internal | public: who can reach its entry points
  data: []                   # the stores it writes, e.g. [postgres, files]; [] for none
  scale: team                # single-user | team | multi-tenant: who uses it
  ui: none                   # none | web | tui | native
```

Every field is optional, and a field left out rules no check out. What some values rule out:

| The profile says | Not checked |
|---|---|
| `kind` `cli`, `plugin` or `library` | health and readiness endpoints, rate limiting, CORS, HTTPS, security headers, CSP, request size limits, error tracking, metrics, a staging environment |
| `exposure: local` | authentication and authorization on entry points, rate limiting, CORS, HTTPS |
| `deploy` `none`, `local` or `package-registry` | health and readiness endpoints, graceful shutdown, error tracking, metrics, zero-downtime deploys |
| `data` with no database (`[]`, or files only) | migrations, down-migrations, connection pooling, transactions, N+1 queries, indexes, query pagination |
| `ui` `none`, `tui` or `native` | XSS, CSP, loading and error states of web requests |

A `cli`, `plugin` or `library` is checked instead for exit codes and error messages, cross-platform
paths and shells, behaviour with no network, install and upgrade paths, and a published surface
that stays compatible.

The reviews judge a safeguard (a pool, a cache, a rate limit, a feature flag) from the same profile:
a missing one is a code risk finding only when the project needs it, and one that is there is a
simplicity finding only when the project does not. The two never ask for opposite things.

`/maister:init` fills the key in from its project analysis when your config has none. Fields it
could not settle are left commented out, and an existing key is left alone; its summary shows what
it wrote. Correct any line by hand. A value Maister does not know is a warning and that field is left
out; it never stops a run.

Without the key, each reviewer works the profile out from `.maister/docs/project/` and says in its
report what it inferred.

## Browser tools

Four steps use a browser: development's browser checks, the user guide's screenshots, the mockup
turn's look at its HTML pages, and the pictures it takes of a mockup version. Maister ships no browser tool. A step uses whichever one your session
has, in this order:

1. `playwright-cli`
2. a Playwright MCP server you configured
3. Claude in Chrome
4. the Claude desktop app's built-in browser

To add one:

```bash
# playwright-cli
npm install -g @playwright/cli

# or a Playwright MCP server, on Claude Code
claude mcp add playwright -- npx @playwright/mcp@latest
```

On GitHub Copilot CLI, use `playwright-cli`: it runs through the shell, which every agent can reach
([Maister on GitHub Copilot CLI](copilot.md)).

A browser step needs to load a page, click and type, read the page, run a script in it and take
screenshots. One tool serves a whole step, and the step's report names which. Screenshots go into
the run's `verification/screenshots/` and `documentation/screenshots/`, and a mockup version's
pictures into its `captures/` folder. A browser step leaves nothing else in the project.

**With no browser tool**, the run says so where it would offer a browser step, names the tools that
would add one, and recommends the way on without a browser:

| Step | Without a browser tool |
|---|---|
| Browser checks | Recommends continuing without them. Chosen anyway, the step reports that it could not run, as a follow-up rather than a defect of the change. |
| User guide | Recommends leaving it off. On, the guide is written without screenshots and says so. |
| Mockup look and pictures | HTML mockups still render: the look is skipped, no pictures are taken and the version is published and says so; the gallery opens in your default browser when you are at the terminal, and its path is named either way. ASCII mockups are the alternative. |

A missing browser tool never fails a run.
