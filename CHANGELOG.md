# Changelog

Notable changes per release, newest first. Anything you have to *do* on upgrade day is called out
under **Upgrading**; read that section before you install a new version over a project with work
in flight.

## 3.1.0

Maister 3.1 adds to 3.0 and removes nothing. The commands keep their names and flags, and your
`.maister/` directory, `.maister/config.yml`, your own workflows and your overlays work unchanged,
with nothing to convert. A run started on 3.0.0 resumes on 3.1, but read **Upgrading** below before
you update with runs in flight: its checkpoints can show less than they did.

### What's new

- **Pages Maister draws itself.** With HTML pages on, the page beside each main document (the
  specification, the plan, the design decisions, the verification report and the others a workflow
  lists) is now drawn by Maister from the Markdown and the run's record, after every change to the
  run, so it always matches its document. A page reads in full with no script. The specification,
  the design decisions and the implementation plan each have a layout of their own, and the plan's
  page shows its waves from the work log. A model writes only the explainer pages. With scripts on,
  every page of a run, explainers included, carries one bar: the run's title, a link to the
  dashboard and a "Pages" menu. Both hosts get the same pages. See
  [Workflows](https://github.com/SkillPanel/maister/blob/master/docs/workflows.md).
- **A redrawn dashboard.** `dashboard.html`, with its script `dashboard.js` beside it, opens on one
  band that says where the run stands (Starting, Running, Needs you, Done or Stopped) with the
  question when a checkpoint waits, and a "Documents" card lists every document with its page.
  Resuming a run that has not ended copies the current dashboard in and draws its pages again, and
  says so in one line; a run that has ended is left as it is.
- **The mockup shell.** Every mockup version is published into one shell, `index.html` in the
  mockups folder: the screens listed by decision area, a start view with a picture of each screen,
  desktop and phone frames, Compare, each screen's notes, a version picker and, for prototypes,
  Live and Still. It needs no server. Each screen's own page is now the screen alone. Three new
  calls of `/maister:mockup-studio`: `--shell` writes the shell for a folder of older versions,
  `--view` serves the folder on a local address (`--view --stop` ends it), and `--capture` takes a
  version's pictures again. See
  [Mockups](https://github.com/SkillPanel/maister/blob/master/docs/mockups.md).
- **A picture of every screen.** After it publishes an HTML version, a mockup turn takes a picture
  of each screen it changed into the version's `captures/` folder, copies the others' from the
  version it built on, and looks at them before it closes. This is part of every turn: in the
  mockup studio, in development, in product design and in quick design. It needs a browser tool;
  without one the version is still published and says that no pictures were taken.
- **Mockups closer to your product.** A mockup of an existing screen now starts from that screen as
  it is, which the grounding pack records, and a turn rebuilds the pack when the files behind the
  screen it changes have changed. A screen can have a phone version, drawn when you ask for a phone,
  mobile or responsive layout, or when the grounding pack records your layout by width.
  `--context=<dir>` hands a turn a folder of source material, such as PDFs, images or notes, which
  it reads and never changes. A turn given no `--fidelity` keeps the fidelity of the version it
  builds on, so a note on a prototype gives the next prototype.
- **Sketches grouped by decision.** Product design and quick design list their sketches under each
  decision area and option; quick design writes its areas as `decision-areas.json` beside
  `decision.md`. Product design's direction checkpoint lists each chosen sketch by its area and
  alternative, with its phone version when it has one. "Investigate first" is listed on every
  product-design area question that carries sketches; on Claude Code, type *details* there for the
  full write-up.
- **Fewer and plainer questions.** A point that the code, the docs, a standard or an earlier answer
  already settles is no longer asked: the next checkpoint lists it under "Decided by the run" with
  what settled it. A purely technical choice says that it is one. Questions no longer carry file
  paths or instructions on how to answer, and on Claude Code the recommended option's preview ends
  with why it is recommended. Open items at a checkpoint say who settles them, a matter a later step
  handles is shown once, and a folder holding a single document is listed as that document.
- **Fix the findings first.** Development's verification checkpoint offers, beside continue and
  stop, to make the fixes you name and verify the whole change again.
- **A plainer publishing checkpoint.** With `--publish`, development's plan checkpoint asks "Plan
  ready. Build it and push the branch?". `--part=NAME` says the run builds one part of a larger
  delivery, and the question then names that part's plan and branch.
- **Models handed in when a session starts.** A script, CI job or launcher that starts Claude Code
  or Copilot CLI can set `MAISTER_SUBAGENTS` to say which models the subagent tiers use, whatever
  project the session opens. It wins over the project's settings, a run keeps the one it started
  with, and one with a mistake is set aside with a warning while the project's settings apply. See
  [Configuration](https://github.com/SkillPanel/maister/blob/master/docs/configuration.md#models-handed-in-when-a-session-starts).
- **Agents stop what they start.** A server, watcher, container or browser an agent starts is
  stopped before the agent returns, even when it fails, and a process it did not start, such as your
  own dev server, is left alone. One it could not stop is listed in the verification report or the
  work log with its process id and port.
- **Standards you can trace.** Each task group's report lists the standards it applied in a table:
  the file, the rule and how it was applied. A lesson you add through `/maister:standards-update`
  records in its candidate file the standards file and the rule it went into and who added it.
  `/maister:init` copies the starter standards with every folder and file writable, so a plugin
  installed read-only no longer leaves you standards you cannot edit.
- **GitHub Copilot CLI.** A run's question is printed as one block to pass to `ask_user` whole, so
  the first question no longer fails over a dropped field. The README points to
  [approving the engine's commands](https://github.com/SkillPanel/maister/blob/master/docs/copilot.md#approving-the-engines-commands),
  which keeps a run from stopping at each step to ask.
- **Quieter runs.** Starting research inside another run, merging the review findings and starting
  a workflow from its own command no longer print warnings or refusals that asked nothing of you.
- **For workflow authors.** A definition can say what kind of checkpoint each gate is, under
  `display.gate_kinds`; it is optional, `/maister:workflow-author nodes` and `preview` show it, and
  `check` notes a gate without one. A definition with a `part` input can word a gate's question for
  one part under `display.part_asks`. A workflow that opens on a checkpoint is now asked with a
  recommendation instead of refused. Maister draws every page a definition's `html_companions`
  declares, so a file a step writes at that path is replaced by the drawn page. The plugin's
  `interface.json` grew by additions only, among them the shape of the standard candidate store and
  the mockup studio's files. See
  [Extending Maister](https://github.com/SkillPanel/maister/blob/master/docs/extending.md).

### Upgrading

1. **Update the plugin.** From your shell:

   ```bash
   claude plugin marketplace update maister-plugins
   claude plugin update maister@maister-plugins
   ```

   Then run `/reload-plugins` or start a new session. On Copilot CLI:
   `copilot plugin update maister@maister-plugins`. Nothing in your project needs converting.
2. **Runs in flight.** A run started on 3.0.0 resumes on 3.1 and keeps the steps it started with.
   Resuming one that has not ended draws its dashboard and its pages again in the 3.1 style and
   says so in one line; explainer pages written on 3.0.0 are left as they were. A run reads its
   workflow's definition from the plugin files it started on. Copilot CLI replaces those files when
   it updates, and Claude Code removes an earlier version's files 14 days after the update. Once
   they are gone, the checkpoints of a development, performance, migration or mockup-studio run
   started on 3.0.0 say that the definition changed since the run started and cannot name the next
   step; the run goes on and every checkpoint is still asked. Research and product-design runs are
   not affected. To avoid it, finish those runs before you update. See
   [Troubleshooting](https://github.com/SkillPanel/maister/blob/master/docs/troubleshooting.md#a-checkpoint-says-the-workflow-changed-since-the-run-started).
3. **Mockup folders from 3.0.0** keep their versions and pages, but have no shell until the next
   turn publishes there or `/maister:mockup-studio --shell --task=<folder>` writes it. Their
   versions have no pictures, and `--capture` declines them. The first turn on top of one draws
   every screen again and takes every picture, which needs a browser tool.
4. **Standards a 3.0.0 setup left read-only.** If adding a standard fails with a permission error,
   make `.maister/docs/standards/` writable once, for example
   `chmod -R u+w .maister/docs/standards`.

## 3.0.0

Maister 3.0 runs every workflow on a workflow engine. Each of the six built-in workflows
(`development`, `research`, `performance`, `migration`, `product-design` and `mockup-studio`) is a
definition: a graph of steps and checkpoints that the engine copies into the run's state when the
run starts, then works through. The workflow, quick and standards commands keep their names, and
your project's `.maister/` directory needs no conversion. This is a major version because two
things a 2.x user relies on change: Node.js 20 is now required, and a task started on 2.x is not resumed by 3.0. Read
**Breaking changes** and **Upgrading** below, and the
[migration guide](https://github.com/SkillPanel/maister/blob/master/docs/upgrading-from-2x.md),
before you install over a project with work in flight.

### What's new

- **Autopilot no longer answers a checkpoint.** Under Copilot CLI's autopilot a run works through
  its steps and Copilot answers the in-step questions, shown as "Answered by the host" and tagged
  "Copilot", but once the plugin's hook has reported on a question in the run, the engine refuses
  any checkpoint answer no person gave, so the run waits until you switch to interactive mode and
  resume.
- **Six built-in workflows on one engine.** Every change to a run's state goes through the engine,
  which refuses what the graph does not allow: a step recorded as done before the checkpoint in
  front of it has an answer, an answer the checkpoint does not offer, a run closed while steps it
  can still reach have not run. A resumed run continues from the graph it copied at its start, so
  a plugin upgrade does not change the steps and checkpoints of a run already in flight.
- **The mockup studio.** `/maister:mockup-studio` draws one new version of a set of mockups each
  time you call it, never asks a question, and keeps every earlier version. `--turn "<note>"`
  draws the next version; `--ground` rebuilds the grounding pack. The grounding pack, in
  `.maister/docs/design-context/`, holds your product's colours, fonts, layout and copy, harvested
  from the codebase, so the screens look like your product. It is built on the first mockup.
  Development and product design draw their mockups through it. See
  [Mockups](https://github.com/SkillPanel/maister/blob/master/docs/mockups.md).
- **Your own workflows and overlays.** A project can define a workflow in
  `.maister/workflows/<name>.yml`, with the plain-language prose for its steps in `<name>.md`
  beside it, and run it like a built-in with `/maister:run <name>`: the same checkpoints,
  dashboard and resume. A step can be prose, one of your skills, one of your agents, or another
  workflow. An overlay adds, tunes or disables steps of a built-in without copying it.
  `/maister:run <name> --check` validates a workflow without starting it, `/maister:run --list`
  shows what the project defines, and `/maister:work` offers one when your task matches it.
  `/maister:workflow-author` interviews you and writes the files. See
  [Extending Maister](https://github.com/SkillPanel/maister/blob/master/docs/extending.md).
- **Checkpoints that can send a run back.** A checkpoint that closes a document offers **revise**
  beside continue and stop. It sends the run back to the step that wrote the document, with a
  note you pick from suggestions or type yourself. That step and everything after it run again,
  and the checkpoint asks once more. A safety ceiling of ten revisions per checkpoint stops a
  runaway loop; after it, the checkpoint offers continue and stop alone.
- **Checkpoints you can read at a glance.** A checkpoint asks one line, and the option to continue
  shows what was done, what runs next, the files to review, the risks still open and who settled
  each decision. On GitHub Copilot CLI the same content is in the question itself.
- **Obvious fixes without a question.** When verification finds issues, in development and
  performance and in migration's issue resolution, every fix that is clear and not risky is made
  without asking, and the run re-checks on its own, up to two times. Only then does it ask about
  what is left. The next checkpoint lists every fix made without asking.
- **A question per finding.** When the specification audit or verification leaves a finding that
  needs your decision, each is asked on its own: the reviewer's proposed change, the alternatives,
  "Accept the risk and list it", the recommended choice with its reason, and the evidence.
  Questions inside a step say what they are about in their own text. In research and product
  design, each design decision is asked one area at a time, with every alternative, its pros and
  cons and a recommendation.
- **Every specification audited before you approve it.** In development and performance, an
  independent agent audits each specification against the codebase before the specification
  checkpoint. It fixes what has one obvious fix and asks you each finding that needs a decision.
  The checkpoint then shows what the audit fixed and what is still open, so the audit has no
  checkpoint of its own. In development and migration the specification step asks only the choices
  still open, such as an approach or an assumption the analysis could not settle; everything else
  is written into the specification as drafted or assumed, for you to review at the checkpoint.
- **Three reviews, sized to your project.** Verification runs your full test suite, your lint,
  type and build checks, and three reviews, each by its own agent: spec conformance, code risk
  and simplicity. They judge against a project profile, the `project` block `/maister:init` writes
  to `.maister/config.yml`, so a command-line tool is not asked for rate limiting. Each review
  also runs on its own: `/maister:reviews-spec`, `/maister:reviews-code-risk` and
  `/maister:reviews-simplicity`.
- **Subagent models per call.** The `subagents` block of `.maister/config.yml` sets the model and
  effort each kind of agent runs on, per workflow or step if you want. Every agent call carries
  the values that apply. By default the reviewers get a stronger model than the clerical agents.
  See [Configuration](https://github.com/SkillPanel/maister/blob/master/docs/configuration.md).
- **A one-page research explainer.** With HTML pages on, each research run writes
  `outputs/research-explainer.html`: the findings in plain words, for a reader who has not read the
  report. It is rewritten as you decide the solution and the design, and each section links to the
  report section that holds its evidence. Every figure on it is one the sources state. Each research
  checkpoint lists it first.
- **Explainers beyond research.** With HTML pages on, four more pages each answer one question
  from several documents, with every figure one a source states and every section linked to its
  evidence. Development writes `implementation/spec-explainer.html` once the audit is done, before
  you approve the specification, and `verification/change-explainer.html` at the end: what was
  built, whether it is safe to merge and what is left. Performance writes
  `verification/performance-explainer.html`: what was slow, what changed and how much faster it
  is. Product design writes `outputs/product-explainer.html` beside the brief, for stakeholders.
- **A live dashboard.** Each run's `dashboard.html` follows the run as it goes: its steps, the
  decisions made and who made them, and the risks still open.
- **Context packs.** `/maister:development`, `/maister:research` and `/maister:product-design`
  take `--context=PATH`: a file or a folder that the run copies into its task directory and reads
  as background at every step.
- **More ways into development.** `/maister:development` takes `--design=PATH`, a product-design
  or quick-design task whose chosen screens become binding references for the plan, the
  implementation and the browser checks; `--architecture=PATH`, a high-level design the
  specification and the plan work within; and `--publish`, which makes approving the plan also
  approve publishing: the run commits on a branch of its own, pushes it and opens a pull request.
  It never merges.
- **Quick design.** `/maister:quick-design` settles one small design question: the options, a
  recommendation, your decision and a one-page record, with a sketch per option when sketches
  help.
- **Built-in standards in nine groups.** The standards Maister ships are grouped as `global`,
  `testing`, `frontend`, `backend`, `data`, `cli`, `mobile`, `jobs` and `infra`. `/maister:init`
  recommends the groups that fit the code it finds, each with its reason, and you take them or
  choose group by group; `global` and `testing` are always recommended. For a project set up on an
  earlier version, `/maister:standards-update --built-in` reviews the built-in rules that changed
  since: rules nobody edited in one question, each rule your team edited on its own, and your own
  rules never. See
  [Standards](https://github.com/SkillPanel/maister/blob/master/docs/standards.md).
- **Lessons kept across runs.** A development, performance or migration run ends by filing what
  the next change should know as standard candidates in `.maister/standard-candidates/`, at most
  five new ones per run. A lesson an earlier run already filed counts as one more sighting, not a
  second candidate. `/maister:standards-update` offers them and recommends one only when two runs
  or more have met it, or when it guards against a named security or data-loss failure. You choose
  which to add and can dismiss the rest with a reason; neither is offered again. A candidate no
  second run meets within 30 days expires. A run never writes a standard itself. Commit the folder
  with your standards, so candidates and dismissals reach your whole team.
- **Update a branch in one command.** `/maister:update-branch` merges the default branch into the
  current one without committing, resolves conflicts from the branch's own intent, runs the
  project's checks and commits the merge. It never pushes, stashes or resets. When the branch
  carries an unfinished run, the run's review afterwards counts only the run's own work, not what
  the merge brought in. `--onto <ref>` merges another branch instead. See the
  [Command Reference](https://github.com/SkillPanel/maister/blob/master/docs/commands.md).
- **Fewer pages and approvals, per workflow.** A `workflows` block in `.maister/config.yml` changes
  a workflow, built-in or your own, without a custom workflow or an overlay. `html_companions`
  says which of a step's documents get an HTML page; an empty list means none. `explainers` turns
  a step's explainer page off. `auto_continue` lists approvals the run takes without asking: it
  takes the continue option, records the decision as the project config's and shows one line in
  place of the question. Only an approval with a single continue option that grants nothing can be
  listed, so one that also allows a push and a pull request is always asked. A listed approval is
  still asked when the step before it recommends revising or stopping. A run reads the block when
  it starts, so an edit applies to the next run. See
  [Configuration](https://github.com/SkillPanel/maister/blob/master/docs/configuration.md).
- **GitHub Copilot CLI.** The `maister` plugin runs the same six workflows on the same engine,
  and its commands are typed as on Claude Code: `/maister:<name>`, not a bare `/development`.
  The plugin now ships hooks there too: a reminder at session start and the guard that stops
  subagents from running commands that throw work away. See
  [Maister on GitHub Copilot CLI](https://github.com/SkillPanel/maister/blob/master/docs/copilot.md).
- **Hooks on Node.js.** Every hook is a Node.js script with no dependencies. None needs bash or jq,
  so they run on Windows too.

### Removed

- **The prose orchestrators.** In 2.x each workflow was a long prose skill that the session
  followed phase by phase. In 3.0 the definition is the workflow, and each workflow's command hands
  the run to the engine. There is no second way to run a built-in workflow.
- **Four review commands.** `/maister:reviews-code` is replaced by `/maister:reviews-code-risk`,
  and `/maister:reviews-pragmatic` by `/maister:reviews-simplicity`.
  `/maister:reviews-reality-check` is gone: `/maister:reviews-spec` checks a change against its
  specification, and the run's claims against evidence. `/maister:reviews-production-readiness` is
  gone: `/maister:reviews-code-risk` covers resilience, security and operational hygiene for the
  way your project is deployed. `/maister:reviews-spec-audit` is unchanged.
- **Flags.** `--type` on development: the analysis finds out whether the task fixes a reproducible
  defect, and writes a failing test first if so. `--code-review` on development: the three reviews
  always run. `--audit` and `--no-audit` on development: every specification is audited before you
  approve it. `--no-visual` on product design: set `mockup_format: ascii` in `.maister/config.yml`
  for mockups drawn as text. `--scope` on `reviews-code` and `--target` on
  `reviews-production-readiness` went with their commands.
- **The bundled browser server.** The plugin no longer starts a Playwright MCP server. Browser
  checks, user documentation with screenshots and the mockup gallery use the browser tool your
  session has: `playwright-cli` first, then a Playwright MCP server you configured, Claude in
  Chrome or the Claude desktop app's built-in browser. Without one, those steps are offered
  without the browser.
- **Approvals that asked nothing new.** Development no longer stops to approve a bug fix's passing
  test; its evidence reaches the verification checkpoint instead. Performance no longer stops to
  approve the checks you just chose. Development's mockups have no review loop of their own: the
  mockup checkpoint's revise sends them back.

### Breaking changes

- **Node.js 20 or newer is required.** In 2.x, Node.js was needed only for HTML mockups. In 3.0
  every workflow runs on the engine, which needs it. Without it, a workflow command stops before it
  creates a task directory and says why.
- **A task started on 2.x is not resumed.** Given a 2.x task directory, `/maister:work`,
  `/maister:run` and each workflow's own command say so and change nothing in it. Its files stay
  readable in place. Development, research and product design can take it as background with
  `--context` in a new run.
- **`--from=PHASE` and `--reset-attempts` are declined.** A resumed run works out what is ready
  from its graph, so there is no phase to jump to and no attempt counter to reset. Both flags are
  declined by name and the run continues without them. To go back inside a run, choose revise at a
  checkpoint.

### Upgrading

The [migration guide](https://github.com/SkillPanel/maister/blob/master/docs/upgrading-from-2x.md)
has every step in detail.

1. **Finish 2.x work on 2.x first**, or plan to start it again on 3.0.
2. **Install Node.js 20 or newer** where you run Claude Code or Copilot CLI. `node --version` shows
   what you have.
3. **Update the plugin.** Automatic updates are off for this marketplace unless you turned them
   on. From your shell:

   ```bash
   claude plugin marketplace update maister-plugins
   claude plugin update maister@maister-plugins
   ```

   Then run `/reload-plugins` or start a new session. On Copilot CLI:
   reinstall once under the new plugin name, as [Maister on GitHub Copilot CLI](https://github.com/SkillPanel/maister/blob/master/docs/copilot.md)
   shows; after that, `copilot plugin update maister@maister-plugins`.
4. **Expect one new permission prompt.** The engine records each step of a run with a command of
   its own. Approve it with "don't ask again", or allow it in your permission settings.
5. **Add a browser tool** if you use browser checks, user documentation with screenshots or the
   mockup gallery: `npm install -g @playwright/cli` for `playwright-cli`, a Playwright MCP server,
   Claude in Chrome or the Claude desktop app's built-in browser. On Copilot CLI, use
   `playwright-cli`.

**To stay on 2.x**, install the 2.x maintenance line. Only one Maister channel can be enabled at a
time, so uninstall the other first:

```bash
/plugin uninstall maister@maister-plugins
/plugin marketplace add SkillPanel/maister#release/2.x
/plugin install maister@maister-plugins-2x
```

On Copilot CLI:

```bash
copilot plugin uninstall maister-copilot@maister-plugins
copilot plugin marketplace add SkillPanel/maister#release/2.x
copilot plugin install maister-copilot@maister-plugins-2x
```

The 2.x line receives fixes only, with no new features, for six months, until **28 May 2027**.
