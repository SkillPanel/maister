# Engine verb tests

`make test` builds the Copilot CLI variant, then runs `node --test tests/engine/*.test.mjs` — Node 20 or newer, nothing installed.
`make test PART=2/4` runs one part, as CI does; `ci-parts.test.mjs` holds the workflow to running every part.

Each test drives `plugins/maister/skills/workflow-engine/scripts/workflow.mjs` the way a workflow
driver does: one verb per call, the patch or request as JSON on stdin (`patch-file.test.mjs`
holds the patch-file route to the same results), and assertions on
the exit code, stdout, stderr and the files left behind. Only the dashboard normalizers
(`issueOf`, `artifactOf`, `decisionOf`, `deriveProgress`) are imported directly.
Most calls run in a worker thread that keeps the engine's modules loaded, since loading them is most
of what a short verb costs; the rest get a process each. `in-process-calls.test.mjs` runs every verb
both ways and holds them to the same result. `MAISTER_TEST_SPAWN=1` gives every call a process: use
it when a test fails and the worker is in doubt.
`quoted-values.test.mjs` sends summaries and decisions holding escaped quotes, backslashes and
control characters through `write-state`, and reads them back with the engine's reader, plus
20,000 seeded random values parsed in process.

- `helpers.mjs` — the scratch project (`<tmp>/.maister/tasks/<type>/<name>/`), the verb runner, the freeze.
- `warm-engine.mjs` — which engine calls run in the worker, and why the others do not;
  `warm-engine-worker.mjs` is the worker.
- `run-part.mjs` — runs one of the Windows parts in CI, dealt out by the times in `windows-seconds.txt` so
  they end at about the same time. Its header says how to renew the list from a CI run.
- `fixtures/definitions/` — a small definition covering a direct node, a gate, the plan executor and a
  `workflow:` sub-run node, plus one the validator rejects. `closing.yml`, its sub-run child
  `closing-child.yml` and `closing.overlay.yml` carry the guards, `on:` edges and declared artifacts
  the `run-complete` checks judge. `recovery.yml` holds an `on: failure` node on the happy path.
  `declared-outputs.yml` is a workflow of its own name whose nodes declare typed values, a file and
  a directory artifact, a three-option gate and the artifacts of a sub-run.
  `finding-review.yml` has a `review` node whose prose declares `review-findings`, read by
  `finding-decisions.test.mjs`, and a gate whose two continues each set two values.
  `head-gate.yml` opens on a gate that needs no step, the checkpoint a driven session composes its
  request for; `gate-request-effect.test.mjs` sends that request and reads each option's effect.
- `fixtures/custom-workflow/` — a workflow no built-in is named after, as a user authors it into their
  project's `.maister/workflows/`: `release-audit.yml` (a fan-out, a guard, a gate of its own, a sub-run,
  a file and a directory artifact, an `on: failure` node), its child `audit-child.yml`, and
  `hardening.overlay.yml` (an added node placed with `before:`, `tune.with` and a profile).
  `custom-workflow.test.mjs` copies them into a scratch project and drives them through every verb.
- `resolution.test.mjs` builds its project, config dir and home directory at test time, so no
  `.claude/` or `.github/` tree is committed and the operator's own `~/.claude` and `~/.copilot` are
  never read.
- `fixtures/runs/` — run directories copied into a scratch project per test: a plan with its companion
  and work log, a pending gate request, a state whose workflow block no freeze proves (`unproven/`), and three task directories
  written by 2.x (`prose-2x/`, `prose-2x-research/`, `prose-2x-product-design/`) that `resume-check` refuses, and
  `free-delivery-threshold/`, a real development run: its state as it recorded it (the definition
  source made repository-relative) as `recorded-state.yml`, beside every file it wrote, emptied.
  The items it kept only in its phase-summary mirror are folded onto the steps that own them, and
  the mirror is gone; `phase-summary-items.json` beside it is the parity reference, extracted from
  the state before the fold, which `prior-context.test.mjs` checks every item of against the render.
  `run-complete.test.mjs` freezes the shipped `development.yml` afresh and replays the recorded
  outcomes and summaries onto it, with and without the absences its nodes sanction.
  `team-calendar-sharing/` is a synthetic product-design run of the same shape — an invented
  enhancement with a UI, whose specification is skipped and whose sketches and final screens are
  drawn — which `product-design.test.mjs` replays onto the shipped `product-design.yml` beside partial
  runs it walks to each of that workflow's gates. It carries no phase-summary mirror: each step's values sit
  on its `node_summaries` entry. Its `outputs/delivery-scope.yml` is kept whole: it is the
  single-repository scope, written without a member title, read beside
  `fixtures/delivery-scope/workspace.yml`, a workspace's, whose members carry one.
  `delivery-scope.test.mjs` checks both against the engine's scope check, with
  `fixtures/delivery-scope/umbrella.yml` as the workspace manifest and `map-form.yml` as the
  lists-written-as-maps shape the check refuses.
  Its `analysis/decision-areas.json` is stamped with the SHA-256 of `analysis/alternatives.md`, so an
  edit to that file re-stamps it. Its `analysis/mockups/` holds the final screens' flat pages, empty,
  and `versions/index.json`, without the version folders.
- `same-questions.mjs` — not a test: what every built-in asks under each driver, held to
  `fixtures/asked-questions.json` and `fixtures/asked-questions-text.json`. One file per built-in,
  `same-questions-<built-in>.test.mjs`, runs it, one test per driver; `same-questions.test.mjs` fails
  when a built-in or a driver has none, and rewrites both snapshots under `SNAPSHOT_QUESTIONS=1`.
- `fixtures/gates/` — answered request documents a test copies over the pending one. `question-set.request.yml`
  is a `kind: question` request as `gate-brief --request` builds it from a three-question set (a
  single choice, one with nothing recommended, a multi-select), with the fields the request writer
  adds; `question-set.answer.yml` and `question-set.other.answer.yml` are answer files for it — an
  id, a list, and an answer in the operator's own words, whose first question answered that way
  sends `option: other`. `in-step-questions.test.mjs` asserts the
  request against the verb's output and folds both answers, so a cockpit can render from them.
- `fixtures/review-doubles/` — the findings three reviewers wrote on one change, recorded in two
  rounds, with the doubles `findings-merge.test.mjs` joins and the different faults it keeps apart.
- `fixtures/decision-areas/` — decision areas as the solution brainstormer writes them, read by
  `area-brief.test.mjs`. `valid.json` is stamped with the SHA-256 of `source.md` beside it, and holds
  an area with more than three alternatives, one with no recommendation, and areas that depend on
  earlier ones. The test refuses a file for each of the sixteen reasons from a table of one-line
  changes to a parsed copy of `valid.json`; only `not-json.json` is committed as bytes, since no
  parsed copy can fail to parse. `policy-classing.json` is not a decision-areas file: it is an
  autonomy policy that classes research's `convergence-decisions`, for the set form's triage
  tests. `golden/` pins what
  `area-brief` renders from `valid.json`: the picker in the `rich` profile (`picker.rich.json`, and
  `picker.rich.open.json` for the area left open), the labels-only picker (`picker.plain.json`), the
  full write-up (`write-up.md`) and the question set a cockpit is sent (`set.json`), each with the
  scratch path masked. `SNAPSHOT_AREAS=1 node --test tests/engine/area-brief.test.mjs` rewrites the
  goldens after a reviewed change to what an area question says. `quick-design/` is a quick-design
  task folder after its output step: `decision.md` whole and the `decision-areas.json` quick
  design writes from it, with only the keys it can fill. `quick-design-areas.test.mjs` loads it,
  walks the two times the file is written, and runs a sketch turn that is sent its areas.

- `guide-template-lint.mjs` — not a test: the step-template lint `make validate` runs over the
  guide beside each built-in definition (or each `--definition=<yml>` given). It checks structure
  only, and each `FAIL:` line fails. `guide-template-lint.test.mjs` runs it
  as a subprocess on the five built-ins and on the good and bad samples under
  `fixtures/guide-template/`, one bad sample per failing check. `node-brief-size.test.mjs` freezes
  each built-in and prints the words of every node's `node-brief` output as a diagnostic table;
  it fails only on a brief that does not print.

- `json-by-file-lint.mjs` — not a test: the lint `make validate` runs over the Copilot build. It
  fails on a here-string, a heredoc or inline JSON for an engine call, and on prose offering one.
  `json-by-file.test.mjs` tests it, and runs the commands the build's engine skill shows.
- `frontmatter-lint.mjs` — not a test: the lint `make validate` runs over every `SKILL.md`, agent
  and command frontmatter in both plugin trees (or each `--file=<md>` given), for the YAML subset
  this repository writes. `frontmatter-lint.test.mjs` runs it as a subprocess on both trees and on
  the samples under `fixtures/frontmatter/`, one bad sample per rule.

- `browser-tool-lint.mjs` — not a test: the lint `make validate` runs over both plugin trees (or
  the trees under `--root=<dir>`). Neither may ship an MCP server, name one browser tool's output
  folder or a bundled server's tool names, or grant a browser server in a Copilot agent's
  allowlist. `browser-tool-lint.test.mjs` runs it on the repository and on scratch roots it plants
  at test time, one offence each.

- `benchmark/` — not a fixture set of the engine's: the engine-turn benchmark's story, a parent
  workflow and its sub-run child, written as a project authors its own (`benchmark/README.md` says
  how to run it on each host). `turn-cost-story.test.mjs` copies it into a scratch project's
  `.maister/workflows/`, validates both definitions and checks that the guarded gate is never asked
  with the default input. `engine-turns.test.mjs` runs `tools/engine-turns.mjs` as a subprocess on
  a Claude Code session file (with a subagent file) and a Copilot events file it writes at test
  time, nothing real in them: both forms of a step's start, `skipped:` lines, a gate, a sub-run
  hand-off, the engine-only turn count, the token totals against the host's totals record,
  `compare`, and that no path, prompt, result or session id reaches the output.

The tests that read the Copilot CLI build get it from `variantRoot()` in `helpers.mjs`. `make test`
builds the variant once into a scratch folder and names it in `MAISTER_TEST_VARIANT`; a test file
run on its own with that variable unset builds its own copy, once per process, into a temp folder
removed on exit, and a file that never asks builds nothing. `copilot-build.test.mjs` checks the
build itself: its name and host marker, the prefix rewrite, the baseline refusals and the guards on
the output folder. `publish-dist-proof.sh` is not part of `make test`: run it by hand
(`bash tests/publish-dist-proof.sh`) after changing `tools/publish-dist.sh`. It copies the working
tree into a scratch source repository with a scratch bare origin, publishes from there, and prints
PASS or FAIL for each of its twelve scenarios — the first publish, a follow-up build, an unchanged
build, a rejected push, the first stable publish, a stale source, a missing baseline, and the five
refusals made before any build (a HEAD that is not the source commit, a dirty tree, a marketplace
ref of the other channel, a diverged source and a tip with no source commit).

Committed fixtures are never written to. State that depends on a definition's graph hash is produced by
freezing at test time, so editing a built-in does not stale a fixture.

## The shell smoke

`make smoke` runs `node tests/shell-smoke.mjs --shell=bash`. Where the suite spawns `node` with an
argv array, the smoke hands every engine call to a shell as one command line in the invocation
contract's form, from a plugin copy and a project whose paths both hold a space: `locate`,
`validate`, `resolve`, the freeze, `run-context` and `node-brief` for a node, two node writes,
`area-brief` at a node that declares no decision areas (its fallback warning, exit 0 and
nothing on stdout), `gate-brief --json`, the dashboard projection and `resume-check`. It then starts each hook from its `hooks.json` entry, as the host does, with sample
input. Last it takes the commands the hooks and the engine print out of their output and runs each as
printed, once from paths with no space and once from paths with one; cmd.exe takes no single quotes,
so it runs only the printed commands that hold none. `--shell` takes `bash`, `zsh`, `pwsh`, `powershell` or `cmd`; cmd.exe lines quote with `"`,
every other shell's with `'`. CI runs it under bash on Ubuntu, and under pwsh, Windows PowerShell,
cmd.exe and Git Bash on Windows, where the paths are written with `\`.
