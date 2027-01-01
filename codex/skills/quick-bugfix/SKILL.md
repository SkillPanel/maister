---
name: quick-bugfix
description: Quick bug fix with TDD red/green gates and complexity escalation
argument-hint: "[bug description]"
---

**Questions on this host.** Codex's question tool, `request_user_input`, takes `{questions: [{id, header, question, options: [{label, description}]}]}`: at most three questions to a call, each with two or three options of its own, the recommended one first with its label ending `(Recommended)`, and a header of 12 characters or fewer. Where the session does not list it, search the deferred tools for `message_user__request_user_input` and ask with that; with neither there, never use `request_user_input_async`, which does not wait: write the question in your message, each option on a line of its own with its label and description, and end the turn; the person's next message is the answer, never a default. Codex adds None of the above, with a note for the person's own words, itself, so no option is Other; the tool has no form, no free-text field and no multi-select. Where this file asks otherwise, ask this way: a form's properties are the call's questions, more than three questions go in further calls of three, options past three are named in the question for the person to give in the note, a free-text answer is asked as typed text after the call, and a multi-select is one yes-or-no question per item, "Yes" first, three to a call, the items answered yes being the selection. A call the engine prints is passed whole, as printed. A refused call, an empty result or None of the above with no note is no answer: ask again, then as plain text in your message, and end the turn; the person types the answer in the next turn.

# Quick Bug Fix

Lightweight TDD-driven bug fix workflow with planning mode. Analyze the bug, present a fix plan for approval, then reproduce with a failing test, fix, and verify. No orchestrator state, no task directory, no subagents.

For complex bugs that grow beyond a quick fix, offers to switch to a full development run, which it starts with the analysis so far.

## Usage

```bash
$maister:quick-bugfix "Login form submits twice on slow connections"
$maister:quick-bugfix "API returns 500 when email contains special characters"
$maister:quick-bugfix "Dark mode toggle doesn't persist after refresh"
```

## When to Use

**Use `$maister:quick-bugfix` when:**
- Bug is reasonably scoped and reproducible
- You have a clear description of expected vs actual behavior
- Fix likely touches a small number of files

**Use `$maister:development` instead when:**
- Bug requires architectural changes
- Multiple subsystems are involved
- You need formal specification and planning

---

## Workflow

### Step 1: Parse Input

**Get the bug description:**

- If provided as argument, use it directly
- If not provided, scan the recent conversation for bug context (error messages, reproduction steps, discussed symptoms). If found, use that as the bug description.
- Only if no argument AND no bug context in session, ask in plain text and wait for the answer — with nothing to pick from it is not a question-tool call, which takes two options or more on Claude Code:
  ```
  "Describe the bug — what's the expected behavior vs actual behavior?"
  ```

### Step 2: Discover Standards

Discover the project's standards as part of analysis and planning (Steps 3–4), relevant to the bug area — not as a bulk upfront read. The Standards Compliance Checklist reference says where the standards come from, how the plan's checklist is written and how it is verified. Before Step 4, print it from the project root with `node <plugin root>/skills/workflow-engine/scripts/workflow.mjs reference` and one `--at='skills/orchestrator-framework/references/standards-compliance-checklist.md § <section>'` for each of its sections — *Where the standards come from*, *Writing the checklist*, *When there are no standards* and *Verifying the checklist* — in one call (the plugin root two levels above this skill's base directory, as an absolute path), never with the read tool, since the plugin sits outside the project and a host may stop the run to ask before that read.

- Read `.maister/docs/INDEX.md` only if it is not already in your context — the project's instructions usually import it. It shows which standards exist.
- **Then read the specific standard files it points to that match the bug area** (e.g. API bug → api + error-handling standards; form bug → validation + frontend standards; query bug → data standards). Reading INDEX.md alone is NOT sufficient — this is mandatory.
- Apply the matched standards in the fix plan (Step 4) and during implementation (Step 6).

If `.maister/docs/INDEX.md` does not exist, note it and suggest `$maister:init` in the completion summary.

### Step 3: Analyze & Assess Complexity

Investigate until you have a root-cause hypothesis backed by file/line evidence, the affected files, and the existing tests that cover them.

**Complexity Escalation Check:**

Assess whether this bug exceeds quick-fix scope. If **2 or more** of these signals are detected, suggest escalation:

| Signal | Example |
|--------|---------|
| Changes span 5+ files across multiple modules | Bug in shared utility affects API, frontend, and background jobs |
| Requires database schema or data model changes | Missing column, wrong relationship, migration needed |
| Multiple valid fix approaches with architectural trade-offs | Could fix at API layer, middleware layer, or client layer |
| Security-sensitive code | Auth, crypto, permissions, input sanitization |
| Root cause unclear after initial analysis | Symptoms don't point to a single location |

**If escalation triggered:**

Use request_user_input — "This bug looks bigger than a quick fix: \<the signals, in a few words\>. How should it go on?":
  1. "Switch to a full development run (Recommended): \<the strongest signal\>" — read `<plugin root>/skills/development/SKILL.md` and follow it (the skill `maister:development`) now, its argument the bug description followed by the analysis so far (root-cause hypothesis, affected files, covering tests), so the run starts from it; this quick fix ends here
  2. "Continue with the quick fix" — proceed, accepting the complexity

**If no escalation needed or user chooses to continue:** proceed to Step 4.

### Step 4: Plan the Fix

**Draft the fix plan without creating, editing or deleting any project file, then present it and ask for approval with `request_user_input`; write the test and the fix only after it is approved.** This host has no plan-mode tool for you to enter.

Standards context from Step 2 and analysis from Step 3 MUST inform the plan.

**Plan content:**

```markdown
## Bug Analysis

**Root Cause**: [hypothesis with evidence — file paths, code references]
**Affected Files**: [list of files that need changes]

## Proposed Fix

[Description of the fix approach — what changes, why this approach]

## Test Strategy

[What the failing test will assert — setup conditions, expected behavior; or, when no test can reach the bug, why, and the check that shows it before and after the fix]

## Applicable Standards

[List each standard file read, with key guidelines extracted from each.
If no standards exist: "No Maister standards found. Consider running `$maister:init`."]

## Standards Compliance Checklist

- [ ] [Guideline from standard file] (from `standards/[path]`)
- [ ] [Guideline from standard file] (from `standards/[path]`)
```

### Approval Gate: Mandatory Sections

**BLOCKING: Do NOT ask for approval until the plan contains:**

1. **"## Bug Analysis"** — root cause hypothesis with evidence
2. **"## Proposed Fix"** — what changes and why
3. **"## Test Strategy"** — what the TDD red test will assert, or the check used instead, and why
4. **"## Applicable Standards"** — standards read and key guidelines
5. **"## Standards Compliance Checklist"** — checkboxes for applicable guidelines, written as the reference's *Writing the checklist* says

If any section is missing, add it before asking for approval.

### Step 5: TDD Red Gate

**Write a failing test that reproduces the bug.**

1. Identify the appropriate test file (existing test suite or create new test file following project conventions)
2. Write a test that:
   - Sets up the conditions that trigger the bug
   - Asserts the **correct** (expected) behavior
   - Should FAIL with current code (proving the bug exists)
3. Run the test

**The test MUST fail**, and because of the bug, not because of a typo, a failed import or a missing name. This proves the bug is real and reproducible.

**If no test can reach the bug**, such as a layout only an eye can judge: say why, name a check that shows it, and run that check now. It must show the bug. Run it again in Step 6, where it must show the fix. A bug that is only hard to test still gets a test.

**If the test passes:**
- The bug may not be what we think, or it's already fixed
- Investigate further — re-read the bug description, check if conditions are correct
- Use request_user_input — "The reproduction test passes: \<the conditions it tested\> already behave as expected. What now?":
  - "The bug's description is accurate: look for other conditions" — investigate further and write a new reproduction
  - one to three generated conditions the bug might need, from the analysis ("Only with an empty cart", "Only after a session timeout"), each rerunning the test under it
  - the user's own condition is the Other answer

### Step 6: Fix & Verify (TDD Green)

**Implement the fix:**

1. Apply the fix based on the approved plan from Step 4
2. **Apply discovered standards** from Step 2
3. Run the failing test, or Step 5's check — it MUST now pass
4. Run the full test file and related test files to check for regressions

**Change only what the task needs.** No renames, reformatting, refactors or improvements to neighbouring code, and no tests, docs or files the task did not call for. When something nearby looks wrong, name it in the Step 7 summary instead of changing it.

**If tests fail after fix:**
- Analyze the failure
- Adjust the fix
- **Fix the code, not the test.** When a test or check fails, fix the code under test: weakening an assertion, skipping or deleting a test, silencing a check or special-casing the test's inputs is not a fix. If the test itself is wrong, say why and change it as its own named step.
- Re-run tests
- Maximum 3 fix-and-verify iterations

**If still failing after 3 attempts:**
- Stop and report the findings, then ask as the escalation check does: "Switch to a full development run (Recommended): three fixes did not pass" starts `maister:development` with the findings; "Stop here" leaves the change as it is

### Step 7: Summary

**Provide completion summary:**

- **Root cause**: What caused the bug
- **Fix**: What was changed and why
- **Files modified**: List of changed files, documents under `.maister/docs/` named as such
- **Standards applied**: Which standards from INDEX.md were followed
- **Docs index**: the check's result (below)
- **Tests**: Which tests were run and their results (including the TDD red→green transition), or the check's result before and after the fix
- **Commit suggestion**: Propose a commit message, with no attribution trailer (no `Co-Authored-By`, no "Generated with" line) unless the person or the project's own instructions ask for one. The host's own default is no such request: a commit you suggest or make carries the proposed message and nothing more

**Post-implementation standards check (mandatory):** after the test is green, go through the `## Standards Compliance Checklist` from the plan file and verify each item as the reference's *Verifying the checklist* says — mark pass/fail and report it in the summary. Address any failure before marking the task complete.

**Docs index (mandatory):** the fix never edits `.maister/docs/INDEX.md` or anything under `.maister/docs/standards/`; name every document it changed under `.maister/docs/` in the summary. A convention worth keeping is suggested in one line for `$maister:standards-update`, never written into a standards file here.

---

## Graceful Fallback

**If `.maister/docs/` does not exist:**

Proceed with the bug fix normally, then note:

```
"No Maister standards found. Consider running `$maister:init` to initialize
project documentation and coding standards for better consistency."
```
