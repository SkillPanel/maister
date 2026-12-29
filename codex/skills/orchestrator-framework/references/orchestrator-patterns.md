# Orchestrator Patterns

What is left of the shared orchestrator rules, kept because something still names it: the gate rule (§ 2, § 2.1, § 2.2) and the artifact summary contract (§ 7). Every other rule now lives with the workflow engine, at the place the index below gives.

**Where the other sections went**. Paths are the engine's, under `skills/workflow-engine/`, unless they name another.

- **§ 1 Delegation Rules** → `<plugin root>/skills/workflow-engine/SKILL.md` § *Delegation by scheme*. The model and effort every agent call carries → `references/verbs.md` § *Model and effort on every agent call*.
- **§ 3 Context Passing & Decisions** → `<plugin root>/skills/workflow-engine/SKILL.md` § *Before anything else* (the run context every delegate prompt carries). A decision a delegate returns is asked as `references/in-node-questions.md` § *How a question is asked* says.
- **§ 4 State Schema** → `references/node-summaries.md` (the `node_summaries` entry, each decision's `by`, each risk's tag), and `references/writing-state.md` § *Project configuration*, § *The common fields* and § *The verification block*.
- **§ 5 Initialization & Resume** → `<plugin root>/skills/workflow-engine/SKILL.md` § *Starting a run* (the run directory and the task-name rule are Step 4), and § *Resume*.
- **§ 6 Issue Resolution** → `agents/verification-runner.md` § *The fix pass* (the fix loop and the documents a fix may touch), `references/in-node-questions.md` § *Findings that need a decision* and § *The fix pass of the specification audit*, and the `implementation-verifier` skill (the stopping question).
- **§ 8 Operator Dashboard** → `<plugin root>/skills/workflow-engine/SKILL.md` § *Operator visibility*. Copying decisions and risks verbatim → `references/node-summaries.md` § *Lifting the summary block of an artifact*.
- **§ 9 HTML Companion Reports** → `references/grammar.md` § 3.2 (which artifacts owe a page) and `references/writing-state.md` § *A missing page* (the draw, the recovery and the registration).
- **§ 10 Finalization: Artifact Reconciliation** → `<plugin root>/skills/workflow-engine/SKILL.md` § *Recording an outcome* (a path a summary lists is checked too), and `references/writing-state.md` § *Ending the run — the wrap-up* (missing files go under **Needs you**).

---

## 2. Phase Gate Behavior

**The gate rule follows the run's driver**: invoke `request_user_input` at every checkpoint when `orchestrator.driver.kind` is absent or `terminal`; ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call — see the workflow engine's `references/gates.md`, *Driver-suspended mode*. Step 0 of the workflow engine's `SKILL.md` carries it into every run.

### 2.1 Resolving session-reminder conflicts (decide ONCE, do not re-litigate at each gate)

Decide the gate policy once, at the run's start, and do not weigh it again at each gate. A permission mode, a reminder to work without stopping, or a compaction summary showing every earlier gate approved sets no policy. Earlier approvals were answers, not a standing yes, and "minimize clarifying questions" covers only your own discretionary asks. Reasoning your way past a gate on any of these is the failure mode: stop and ask it.

### 2.2 In-node questions under a non-terminal driver

A question a phase asks inside itself follows the run's driver: the workflow engine's `references/in-node-questions.md` § *In-node questions* holds the rule, the defaults a run takes when nobody can be asked (§ *When nobody can be asked*), and what is never defaulted past.

---

## 7. Artifact Summary Contract

Workflow artifacts accumulate deep detail for subagent context — but the human operator needs the signal, not the dump. Every markdown artifact written into the task directory MUST open with this block, before any other content (after the H1 title if one exists):

```markdown
## TL;DR
[what the person gets, in one plain sentence; then up to 4 lines of conclusions]
Left out: [what is not covered; leave the line out when nothing is]

## Key Decisions
- [decision] — [one-line rationale]

## Open Questions / Risks
- [what could go wrong and for whom, in one plain sentence; the technical detail after it] → [what would change, when there is a fix to offer]
- Your choice: [question]? → [way] — [what it changes] | [way] — [what it changes] | Leaning: [way] — [why]
```

**Rules**:
- TL;DR is at most 5 lines, the `Left out:` line included. The first sentence of the TL;DR says what the person gets, in plain words that make sense alone: no file, function or path names, and never opening with yes, no or mostly. Add one line starting exactly `Left out:` when something is left out. It is shown word for word on a driver's card. Plain: "A lent book can be marked as back, and is then yours again with no borrower." Not: "Add `returnBook(list, id)` beside `lendBook` in `src/books.mjs`." A verdict or a "nothing asked" opens the same way: "The specification can be planned as it stands; two small gaps are fixed." and "You were asked nothing: the task and the code answer every question."
- The rest of the TL;DR states conclusions, not process, in the user's words rather than state keys or internal flags.
- **An open product choice is marked.** A choice that changes what people get, or who may do something, and that the writer could not settle, is one `Your choice:` line, its ways in the reader's words, each with what it changes for the people who use the result, with no option called recommended by a mark. Every way is complete: picked as written, it needs no second question, its details in it ("until 21:30, then hold it until 9:00", never "a set limit"); with too many combinations, the two to four likeliest. The line ends with the way you lean to, in its full words as written before its dash, and why, or, when you lean to none, with `| No leaning: [what is missing to lean to one]`, in one sentence of at most 120 characters; a leaning is no answer, and the choice is asked all the same. The checkpoint asks it before anything recommends approval. A choice the step also asks as a question is marked in that question's exact words; one already answered is not marked but stated under Key Decisions. A choice a later step of the run asks is no such line: say after the arrow which step settles it. Once answered, the line goes and the answer stands under Key Decisions, and so does a choice the step itself asked and the person answered. A document that restates a choice an earlier document of the run marks copies that line word for word, the same question, ways and leaning, so the run asks it once. A technical point that changes nothing for the people who use the result is no choice of theirs: settle it, and record it under Key Decisions with its reason.
- **Who chose is "a person".** What a person chose reads "chosen by a person", never "you", "your answer" or a name: a document is read by others too. Credit them with what they said and no more, and name a detail they left out as the document's or the run's: "A few days, chosen by a person; 7 days, as the document recommends", never "The 7 days are your answer".
- **Paths are the project's, not the computer's.** A path inside the project is written from the project's root (`src/books.mjs`, `.maister/tasks/…/spec.md`) and one outside it with `~` for the home folder, never as an absolute path, also in a command you quote: a document is shared, and an absolute path carries the account name with it. Absolute paths in a prompt or a brief are for opening files.
- List Key Decisions and Open Questions / Risks most important first, each led by a short sentence that stands on its own: a gate question shows only the first three of each, by that sentence alone.
- These lines reach the user at a gate, so they follow the workflow engine's *Speaking to the user*.
- **An earlier open point keeps its words.** A risk that an earlier phase or a document you were given lists, and that is still open, is copied word for word with its change, so a checkpoint shows it once. Reword it only when its meaning changed: it is then a new point.
- A risk's lead sentence says what could go wrong and for whom, and its technical detail comes after: the workflow engine's `references/node-summaries.md` § *In the words of the reader* holds the rule.
- A risk or open question that waits on a choice is written to the person reading the gate, as "you", and never names a role (owner, lead, operator, reviewer) as the one who decides: who is asked is decided outside the run, so a named role can send the reader to someone else.
- Write a risk the user could act on as `<risk> → <what would change>`: it is lifted as an `open` risk whose `change` is the part after the arrow, and a revise at the gate offers that change. A trade-off already accepted or a follow-up outside this run says so in its text, so it is lifted with that tag instead. So does a point a later step of the same run settles: after the arrow, say which step and what it does (`→ the specification validates the limit`), and it is lifted as handled later, asking nothing of the reader now.
- Omit `Key Decisions` / `Open Questions / Risks` sections entirely when empty — never write "None".
- Full detail follows below the block, unchanged. The block is a lens, not a replacement.
- A reviewer's own grading notes (why it rated a finding medium) belong in the body, not in Key Decisions.
- Key Decisions holds only what the writer settled, each with what settles it as its rationale: a file, a project standard, a document, an earlier answer. A recommendation or a conclusion goes in the TL;DR and the body, and a choice that waits on a person under Open Questions / Risks: the block is lifted as decisions of the run, so a recommendation written there would read as decided.
- Applies to every artifact-writing subagent and skill. Orchestrators MUST include the contract in every artifact-writing prompt (the `summary contract:` line of `run-context`).
- The step that ran the writer lifts the block into its `node_summaries` entry as the workflow engine's `references/node-summaries.md` says. What each risk tag means is its § *What a risk is*, and each decision's `by` its § *Who settled a decision*.

**Exempt**: `orchestrator-state.yml`, `dashboard-data.js`, raw mockup files, screenshots, and incremental logs (`work-log.md` — append-only, gets no retroactive TL;DR).
