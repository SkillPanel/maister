This file is part of `<plugin root>/skills/workflow-author/SKILL.md`, moved whole by the build; a relative path in it such as `references/<x>.md` is relative to `<plugin root>/skills/workflow-author/`.

## `new <name>`

**Refuse first**, each with its reason and the way on:

- a name outside the grammar's charset (§ 3) — suggest the nearest legal spelling;
- a name that already has a file in `.maister/workflows/` — offer `check` or `preview` on it;
- a built-in's name (`locate` answers `from: builtin`) — a new file under that name is an eject;
  route to `overlay <name>` and *Overlay or eject* below;
- a legacy task-folder name (`bug-fixes`, `enhancements`, `new-features`, `refactoring`,
  `mockups`) — a run's folder is its workflow's name, and those folders are skipped by every run
  reader.

**Interview**, short, in this order — each answer shapes the next question. **Ask by meaning**:
the question and the option labels say what the author is deciding ("Should someone approve
after this step?", "What does someone give it when they start it?"), and the engine's term —
`direct:`, a gate, a guard, `bool` — appears only in an option's description, so an author who
has never read the definition format can still answer. The headings below are for you, not the
questions:

1. **What is it for, and when should someone use it?** One line. It becomes `description:`, which
   is how `/maister:work` offers the workflow; the companion's opening paragraph expands it.
2. **Inputs** — name, type (`string`, `bool`, `path`), required or defaulted (§ 8.1). A run can
   carry at most one `tracker_key`.
3. **Phases, in order.** For each: an id, a one-line title, and what does the work —
   - `direct:` — the engine follows a section the author writes in the companion; the default
     for a step described in words;
   - `skill:` / `agent:` — something that already exists. Offer what resolves: the project's
     `.claude/skills` and `.claude/agents`, the author's own, this plugin's, installed plugins
     (§ 5.1). A name that resolves nowhere is allowed but warns — say so;
   - `workflow:` — another workflow as a child run, only if that workflow is child-capable
     (§ 13.1).
4. **Gates.** After which phases should a person approve before the run goes on? Propose one after
   each phase that produces something reviewable; each gate gets one continue option and at least
   one stop (§ 6), or one continue per way on when the gate decides the optional phase after it. Where the author wants a way to send a document back, add a revise option
   naming the node that wrote it (§ 6). The engine's node conventions already say how a step a
   revise names runs again; its section takes a **Re-run.** part only for what it does beyond them
   (§ 11). Propose its `display.revised_asks` question too, what the gate asks when it comes back, and
   a `display.asks` question where the gate's title makes a poor one (§ 3.1). **What kind of checkpoint is each gate?** Propose the kind from what the gate approves —
   a scope, a plan, code, documentation — out of the grammar's closed list (§ 3.1); the answer
   becomes `display.gate_kinds`. A gate none fits is left out. The kind only labels the gate for
   a tool that shows or routes checkpoints; it changes nothing about how the gate is asked.
5. **Optional stretches.** A phase that runs only sometimes is guarded by a `bool` — an input, a
   value an earlier node records, or a value the answer to the gate before it sets (§ 6, § 7). A
   stretch either of two gates can switch on joins their values with `||`; a stretch that needs
   two values at once joins them with `&&`, which binds tighter. There are no parentheses, so a
   condition that needs them is turned into one recorded `bool`.
6. **Artifacts and values** each phase declares (§ 8.2): literal paths relative to the run's task
   directory; values as `bool`, `id` or `enum` rather than `string` where they are handles.
   Name each file for its subject (`outputs/research-report.md`, `analysis/gap-analysis.md`):
   Claude Code refuses a subagent's Write of a file whose name starts with report, summary,
   findings or analysis and ends in `.md`, and the check warns `subagent-artifact-name` on one.
   **Which of those documents should also get an HTML page for people to read?** Offer each
   declared markdown artifact by what it holds; the answer becomes the `html_companions` block
   (§ 3.2), keyed by node id and listing artifact keys; the engine draws each such page from its
   markdown. None is a fine answer — a definition without the block owes no page.
7. **What does each step described in words need beyond the usual?** For each `direct:` step:
   the questions it may ask, each with the answer it takes when nobody can be asked; how many
   attempts it may make before giving up (a budget, 1 to 10); what its closing summary must carry
   for the next gate (a summary hint); an artifact it may rightly leave unwritten, and why; and,
   for a step a gate follows, which continue option each value of one of its inputs should
   recommend. "Nothing" is the common answer — such a step needs no prose at all.
8. **Will another workflow call this one?** Only on request, apply the child-capable recipe
   (§ 13.1): the `embedded` input, the guarded closing node, a workflow-level `outputs:` block and
   a default for every in-node question. Ask whether it behaves differently as a child — writes
   elsewhere, skips a step, returns something else — and write an `## Embedded mode` section only
   where the workflow behaves differently as a child, saying how.
9. **Will this workflow change the project's code?** Propose the answer from the phases given: a
   phase that implements, fixes or migrates says yes, and so does a child workflow that does. Yes
   becomes `changes_code: true` (§ 3); no leaves the line out.

**Write the pair.**

- `<name>.yml` — `name`, `version: 1`, `description`, `changes_code` when the answer was yes,
  `inputs`, `nodes` wired by `needs` in the
  order given, gates after the phases chosen, guards, outputs, `html_companions` when any page was
  chosen, `display.titles` for every node, `display.gate_kinds` for each gate given a kind,
  `display.main_result` naming the page or pages that are the run's result, in the order to try.
  Pass what a node needs from earlier ones through `with:` using `${…}` references inside its
  `needs` closure (§ 9); a value a skipped node may leave null is read from state by the prose,
  not interpolated (§ 9).
  Then a top-level `brief:` block (§ 3.3) carrying the step data the interview gave, only for the
  steps that have any: `budget`,
  `absent` (artifact key → reason), `recommends` (`with:` key → value → continue option) and
  `context` (the context keys the step records, which its closing patch then shows). It
  sits outside the graph hash. The answer a question takes when nobody can be asked goes in its
  **Without question sets** line, not here.
- `<name>.md` — an `# H1` title; an opening paragraph saying what the workflow is for and when to
  use it; then a section only for a `direct:` step that asks a question, keeps a budget or has a
  summary hint, headed ``## `<name>` `` with the name after `direct:` (§ 11). Every other `direct:`
  step gets no section: it runs from the engine's node conventions alone, and the check resolves it
  `from: conventions`. A section follows the template (§ 11): the bold run-in parts **Does.**,
  **Asks.**, **Writes.**, **Summary.**, **Re-run.**, **Budget.**, in that order, each only when the
  step has something of its own to say there. **Asks.** carries one
  ``**With question sets** (`<id>`): …`` line and one ``**Without question sets** (`<id>`): …``
  line per question id, each at the start of its line, the Without line stating the default — the
  one place it is written; a question that asks the person what the task means is marked
  ``(clarification, `<id>`)``, so the run settles it as a fact only with the question reader's
  agreement; a line whose whole set a driver may change in one answer adds the word `rework`
  beside it, ``(rework, `<id>`)`` or ``(clarification, rework, `<id>`)``, and a node that declares
  more than one set on marked lines spells each question id `<declared>-<topic>`, the whole id
  within the 41-character question id rule; **Budget.** says what each further attempt does differently, the
  number staying in `brief:`.
  Each section is a short, honest stub the author will finish. It never restates a convention —
  checking the declared artifacts, how a revised step runs again, what a summary for a gate holds.
  A fix loop inside one node follows § 13.2. The engine checks the declared artifacts at each node
  and at the close, and draws each declared document's page at every state write; the closing
  node relays what it reports.

Then run **check** on the new name and report. End with the next steps: finish each section
written, `/maister:workflow-author preview <name>`, then `/maister:run <name>` — before each step
the run prints the step's `node-brief` (its conventions, its `brief:` data and its section), which
is everything that step runs from.
