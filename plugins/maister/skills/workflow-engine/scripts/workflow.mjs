/**
 * The workflow engine's single entry point.
 *
 * Invoked in the exec form — `node <path to this file> <verb> [flags]` — with
 * no shebang and no reliance on an executable bit, so it behaves the same on a
 * Windows checkout with no POSIX shell as it does anywhere else. Zero
 * dependencies, `node:` builtins only, Node >= 20.
 *
 * The verbs, one contract:
 *
 *   validate       --definition and/or repeatable --overlay   JSON on stdout
 *   resolve        --definition, --overlay…, --profile        JSON on stdout
 *   diagram        the same, plus optional --out              Mermaid text
 *   locate         optional --name, with it --overlay…, --profile   JSON on stdout
 *                  (one workflow found by the name it is run by, with the
 *                  --definition and --overlay values the three verbs above
 *                  take; without --name, the project's own workflows; with
 *                  --state instead, the definition, overlays and profile
 *                  that run recorded and the kind of each of its gates)
 *   write-state    --state, --patch-file (or the patch as JSON on stdin),
 *                  --host at the freeze (claude, copilot, codex, agy or opencode), optional
 *                  --no-open (the freeze opens the run's dashboard otherwise),
 *                  optional --next
 *                                                             changed paths
 *                  (and, for a node's question set, a blank line and the
 *                  `ask:` line naming the ids still to ask, or `none`; then,
 *                  when a node it completed owes a page the write's draw
 *                  did not leave on disk, a blank line and one
 *                  `companion-missing: <node> <path>` line per file, then
 *                  the `rules:` line naming their recovery; last, on a
 *                  write that completed or skipped a node, a blank line and
 *                  `next: <id> (<title>) — run node-brief for it`, or
 *                  `next: none — …` when only the closing patch is left).
 *                  With --next, a landed write other than the freeze then
 *                  walks the run: a blank line, one `skipped:` line per
 *                  off-path step it recorded skipped, and one `next:` line in
 *                  place of the one above — `next: <id> (<title>) — its brief
 *                  follows`, then a blank line and the step's brief as
 *                  node-brief prints it, or the closing patch's line; a walk
 *                  that cannot finish prints one `warning:` line and the
 *                  `next:` line the state then gives, at exit 0
 *                  With --based-on, the digest state-digest printed, it is
 *                  refused `state-changed` when the state has another by now
 *   state-digest   --state                       the digest of the file's bytes
 *   gate-request   --state, --patch-file (or the request as JSON on stdin);
 *                  or --state, --node [--reask | --patch-file holding the
 *                  node's question set] [--choices=ask|past|explained,
 *                  explained with its explanations in --patch-file], the
 *                  request built as gate-brief --request builds it
 *                                                             the files written
 *                  (the request file, the gate index and the pending marker);
 *                  a gate its guard skips is refused `gate-guard-false`, as
 *                  `gate-brief` refuses it, before anything is written; each
 *                  option's effect is set from the frozen definition, so a
 *                  request sent as a document need not state it
 *   gate-answer    --state, --node, --answer-file (or the answer as JSON on
 *                  stdin)                                     the files written:
 *                  a person's answer to the suspended gate, recorded by the
 *                  edition's gate module; the answer file is the driver's
 *                  gates/<node>.answer.<who>.yml in the run; refused
 *                  `gate-answer-unavailable` in an edition without the
 *                  module, with nothing read or written
 *   gate-prepare   --state, --node [--check]                  what the edition
 *                  prints: its preparation before a gate of a kind it lists
 *                  in lib/gate-prepare.json, run before the gate is asked or
 *                  requested, or before a running step it lists there closes;
 *                  refused `gate-prepare-unavailable` in an
 *                  edition without the module, and `gate-prepare-not-frozen`,
 *                  `gate-prepare-not-a-gate`, `gate-prepare-kind-unlisted` or
 *                  `gate-prepare-step-not-running`
 *                  for a run, node or kind it does not prepare, before the
 *                  module sees them, with nothing written; a module that
 *                  throws or answers no object is refused
 *                  `gate-prepare-failed`, and the gate is still asked or
 *                  the step still closed
 *   gate-revise    --state, --node, --option, --patch-file (or the note as
 *                  JSON on stdin)                             changed paths
 *                  (the stretch from the option's rerun node to the gate reset
 *                  in one write, with the operator's note on the gate; at
 *                  `--node=held-approval`, the owning node and everything
 *                  downstream of it, closing node included)
 *   move-base      --state, optional --to, --reason           changed paths
 *                  (the run's base commit moved, the replaced one kept under
 *                  `task.base_commit.previous` with the reason), then a blank
 *                  line and `moved: <old> → <new> (<rule>)`; a target that is
 *                  the base already writes nothing and prints only
 *                  `unchanged: <base> (<rule>)`. The base rule: with --to, the
 *                  commit it names; without it, HEAD's second parent, the
 *                  merged tip, when HEAD is a merge (`merged tip: HEAD is a
 *                  merge`), and HEAD when it is not (`HEAD: not a merge`),
 *                  whether the run's work is committed, uncommitted or both.
 *                  Refused while a merge is in progress, and unless the base
 *                  is an ancestor of the target and the target an ancestor of
 *                  HEAD
 *   update-branch-result  --state and/or --result, optional --checks,
 *                  --patch-file (<target dir>/.update-branch-draft.json) or
 *                  the draft as JSON on stdin                 JSON on stdout
 *                  (the result `update-branch` leaves: the session's draft
 *                  checked against its shape, the facts git and the run
 *                  record added — branch, full shas, the merge commit, the
 *                  start commit moved, the driver, the runner's checks — and
 *                  written whole to --result, else <run>/update-branch.json)
 *   prior-context  --state, optional --background, --node     the prior phases'
 *                  decisions and risks as markdown to paste into a delegate
 *                  prompt; with --node, the node's run context first and a
 *                  blank line — read-only over a run
 *   run-context    --state, --node                            the run-scoped
 *                  context a delegate prompt carries — task directory, HTML
 *                  guide or off, documentation, scratch rule, summary contract
 *                  and the companions the node owes — as markdown to paste;
 *                  read-only over a run
 *   node-brief     --state, --node, optional --read-only      what a node
 *                  reads before it runs — how it runs, its guard, attempt,
 *                  inputs filled in, writes, questions, the checkpoint it
 *                  feeds, its brief: data and the convention rows that apply,
 *                  then its own section of the guide, as markdown. It writes
 *                  to the run: a ready step is recorded running, a gate that
 *                  passes by itself is recorded, display files are written.
 *                  With --read-only the same brief and nothing written
 *   gate-brief     --state, --node, optional one of --oneline,
 *                  --json [--picker=rich|plain], --checkpoint, --request
 *                  [--reask=<revise option>], --ask [--picker=rich|plain]
 *                  [--note=<revise option> | --details]; any of the last
 *                  four also [--choices=ask|past|explained], how a product
 *                  choice still open at the gate is asked, `explained`
 *                  (--ask, --json or --request) with its words in
 *                  --patch-file;
 *                  with --patch-file alone (--checkpoint, --request or --ask
 *                  only) the question set a running node asks
 *                  inside itself                              the gate brief:
 *                  with no form, the closing summary and the node that runs
 *                  next as text; --checkpoint the checkpoint, the one
 *                  structured object every surface projects from; --json the
 *                  in-session picker projected from it for the asking tool
 *                  (--picker), with the full brief as `more_details`;
 *                  --request the whole driven gate request, its question
 *                  opened by a line asking for the note when --reask names
 *                  the revise answered without one; --oneline the
 *                  one-line fallback a request's summary carries; --ask the
 *                  labels-only question tool's call arguments as JSON, on
 *                  Copilot below the brief's `question:` line, and nothing
 *                  else — the gate's, a revise's note question's
 *                  under --note, a question set's under --patch-file (the
 *                  file then deleted) — or the full brief under --details;
 *                  under the rich profile, the call of a question tool that
 *                  shows a description under each option, below the `question:`
 *                  line and one line for what each answer means — reads
 *                  the run, and writes no state: its display/next.json, the
 *                  panel an editor extension draws above the question, and the
 *                  dashboard's data, and under --ask what the asking needs.
 *                  With --read-only, never beside --ask or --patch-file,
 *                  nothing. --node
 *                  names a frozen gate, or held-approval: the checkpoint a
 *                  run raises before it closes while choices are held
 *   area-brief     --state, --node (the convergence node asking), and one of
 *                  --area --json [--picker=rich|plain] (with rich, optionally
 *                  --details: the area asked again with its write-up as the
 *                  question, the whole write-up written to briefs/ when it
 *                  did not fit), --area --ask [--details], --area alone, or
 *                  --patch-file with --area
 *                  repeated or omitted; or --check alone, --node then also
 *                  the brainstorm node itself
 *                                                             one decision
 *                  area of the brainstorm: the picker as JSON, the write-up as
 *                  markdown, or the driven question set written to the patch
 *                  file; --check reports whether the file is valid and stamped
 *                  from the markdown as it stands; a file it cannot use is a
 *                  warning and nothing to paste — reads the run, writes no state
 *   finding-brief  --state, --node (the reviewing node asking), --findings-file,
 *                  optional --patch-file                     the reviewer's
 *                  findings as the node's question set, one question per
 *                  finding with an accept-the-risk choice added: the set as
 *                  JSON on stdout, or written to the patch file; a findings
 *                  list it cannot use is a warning and nothing to paste —
 *                  reads the run, writes no state
 *   resume-check   optional --state, optional --no-open      JSON on stdout
 *                  (the frozen workflow's name, overlays and profile, the gate
 *                  a run waits on with its answer files, or the refusal for a
 *                  directory the engine does not resume, a 2.x one among them)
 *                  — read-only over a run; opens the run's dashboard for a run
 *                  it accepts. With no --state, the runs waiting on a gate
 *                  under the working directory, opening and writing nothing
 *   subrun-path    --state (the parent's), --node             JSON on stdout
 *                  (a workflow: node's child run directory, relative to the
 *                  project root, and its run id: the one the parent recorded,
 *                  else the one the sub-run naming rule gives, with what that
 *                  directory holds now) — read-only over a run
 *   subrun-handoff --state (the parent's), --node, optional --at
 *                                                            the writes' paths,
 *                  then one line: waiting:, started:, stopped: or next:
 *                  (adopts the child that ended — W4 — records the skips a
 *                  false guard leaves due, starts the next child — W1, W2,
 *                  W3) — writes the run and the child; JSON on a refusal.
 *                  A next: line, and a started: line under a terminal
 *                  driver, is followed by the walk write-state --next
 *                  prints, of the parent or of the child
 *   import         --state, --to (a folder of the run), repeatable --from,
 *                  optional --as                            JSON on stdout
 *                  (each source copied into the run byte for byte, a
 *                  directory recursively, and each one it could not copy
 *                  with its reason, also a `warning:` line when another was
 *                  copied; exit 1 only when none was) — writes the copies
 *                  and no state
 *   wave-start     --plan, --wave, --groups                   JSON on stdout
 *                  (the wave's start heading appended to the work log beside
 *                  the plan, then the run's displays re-projected and its
 *                  pages drawn again)
 *   group-done     --plan, --groups, --entry-file             JSON on stdout
 *                  (accepted groups recorded in one call: their checkboxes
 *                  marked, the plan's page drawn again, one work-log entry
 *                  each under the wave that started it, the displays
 *                  re-projected and every page of the run drawn again)
 *   sync-plan      --plan                                     JSON on stdout
 *                  (the plan's page drawn again from the markdown plan; a
 *                  no-op with HTML output off, or with no run around the
 *                  plan and no page beside it)
 *   draw-pages     --state, --file, or both                  one line per page
 *                  (each declared document's page drawn from its markdown,
 *                  written only when its text changed: page-drawn:,
 *                  page-unchanged:, page-undrawn:, shape-departure:,
 *                  pages-off: or no-page:) — writes only page files
 *   dispatch-model --agent (comma-separated), --host, optional --state,
 *                  --node (with --state) and --tier         one line per agent
 *                  naming the model and effort its call carries, or `omit`,
 *                  and the level that answered; then any notes — the run's
 *                  frozen block with --state, else the project's config.yml
 *                  — read-only
 *   review-brief   --state, or --task-path with --base; optional --base,
 *                  --cycle, --recheck=tests-only|reviews with --fixed-issues,
 *                  --recheck=fix with --fix-scope (--fixed-issues optional;
 *                  --fix-scope also scopes the other two), or --refresh
 *                                                          the path of the
 *                  verification cycle's review brief it wrote — what changed
 *                  since the run's base commit, the run's documents by path,
 *                  the plan, the test result, the profile, and on a re-check
 *                  the issues and the fix's snapshots; after `move-base` the
                  brief is full with `fix: null` and carries `base_moved_from`,
                  and a re-check becomes a full cycle with a
                  `warning: review-brief-base-moved`; a scoped re-check whose
                  fix is large or leaves its scope becomes a full cycle with
                  `recheck_widened` and a `warning: review-brief-recheck-widened`;
                  a part it cannot fill is a
 *                  `warning:` line — writes only under the run's verification/
 *   browser-scenarios --state, --node                    the browser scenarios
 *                  a re-run runs again and why, from the last browser
 *                  report, the note that sent the run back and the files
 *                  changed since those checks — read-only
 *   findings-merge --state, or --task-path; optional --cycle  JSON on stdout
 *                  (the cycle's reviewer findings merged into findings.json,
 *                  its counts, the issues_found projection, suite_run,
 *                  suite_rule and suite_search) —
 *                  writes under the run's verification/, and with --state
 *                  records issues_found, suite_run, suite_rule and
 *                  suite_search in the run's verification_context
 *   project-profile --patch-file (.maister/.project-profile.json) or the
 *                  detected profile as JSON on stdin; optional --fill
 *                                                          JSON on stdout
 *                  (the profile `init` detected, written into the project's
 *                  .maister/config.yml under `project:` — appended, or the
 *                  file created — only when no `project:` key is there;
 *                  an existing key is kept as it is, or with --fill gets the
 *                  fields it lacks or holds commented out, every field it
 *                  sets left alone)
 *   runner-result  --state, --node, optional --runner, --patch-file (or the
 *                  result as JSON on stdin)                   JSON on stdout
 *                  (a runner's result — `--runner=verification`, the
 *                  default, or `implementation` — checked, stamped with the
 *                  node, its attempt and the cycle or pass, and written to
 *                  <runner>/runner-result.json)
 *   runner-step    --state, --node, optional --runner and --answered
 *                                                             JSON on stdout
 *                  (what the node running the loop does next: keep it
 *                  inline, dispatch the runner and with what to resume, ask
 *                  the decision the runner returned, or close on its end)
 *                  — writes only <runner>/decisions-<cycle or pass>.json
 *   in-flight      --state, --node, optional --runner, and one of
 *                  --record=<id>:<output>,…, --agents=<id>:<agent id>,…
 *                  or --ended=<id>,…                       JSON on stdout
 *                  (the agents a loop sent and that have not reported,
 *                  in <runner>/in-flight.json: recorded with the calling
 *                  session before each is sent, its stale output cleared;
 *                  the host's agent ids attached; or marked ended without
 *                  their output)
 *   reference      --at=<file>[ § <heading>], repeatable    the text
 *                  (a section of one of the plugin's own Markdown files,
 *                  printed under 20,000 characters, or refused with the
 *                  file's headings and their sizes)
 *   scratch-dir    --for, optional --state       the new directory's path
 *                  (a fresh directory inside the project, ignored by git,
 *                  for a file read back later: <run>/scratch/<for>-… with
 *                  --state, else .maister/scratch/<for>-…)
 *
 * and one exit-code table: 0 success, 1 the input was rejected (the JSON report
 * is still printed, so a caller always has the reasons), 2 the tooling itself
 * failed. A usage error's own `usage:` line comes first, then the verb's whole
 * usage line (`USAGE`), so one retry can fix every flag. The separation is what lets a caller distinguish "your definition is
 * wrong" from "the engine is broken" without parsing prose.
 *
 * The verbs that brief a moment or refuse a state change — `gate-brief`,
 * `area-brief`, `finding-brief`, `gate-revise`, `write-state`, `move-base` and
 * `run-complete` — also name the reference section that governs it, in one
 * spelling, `rules: <file> § <heading>`: the last stdout paragraph of a text
 * form, a `rules` key of a `--json` form, one stderr line after a refusal's
 * message and before any `warning:`. Closed documents a driver reads and usage
 * errors carry none (`RULES`). `node-brief` names its rules too, as a line of
 * its header rather than the last paragraph (`RULES`).
 *
 * Why the patch arrives in a file or on stdin rather than as an argument: no
 * quoting has to survive a shell, which is the same Windows-without-a-shell
 * constraint that shapes the invocation form. A driver writes the file with its
 * own file tool and names it with `--patch-file`; stdin stays for scripts, tests
 * and hosts with no file tool. A JSON heredoc is the form the shell-safety checks
 * of an agent host refuse, and a file needs no quoting in any shell. A run's
 * first patch, sent before the run directory exists, may come from a directory
 * `scratch-dir --for=freeze` made (`freezePatchPlace`).
 *
 * This file owns argument parsing, the exit-code table and the unknown-version
 * degradation. Everything else lives in `lib/`, one module per concern, loaded
 * only when the verb that needs it is asked for. A module that is not present
 * is reported on stderr at exit 2 — never treated as a quiet success, because a
 * verb that appears to work while writing nothing is the exact failure mode the
 * engine exists to remove.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isNewerVersion, readDefinition } from './lib/definition.mjs';
// Shared with the session-start hook, which warns on the same detection, so it
// sits at the plugin root beside `canonical.mjs` rather than in this skill.
import { findEditionCollision } from '../../../lib/editions.mjs';
import { HOSTS, SHIPPED_HOST, hostsText } from '../../../lib/host.mjs';
import { NOTE_LINE, NO_OPTIONS_LINE, QUESTION_LINE, REST_NOTE, TYPED_LINE, askText, gateTarget, printedAsk, recordAsk } from './lib/ask-record.mjs';
// Shared with the umbrella runtime's `--input-file`: one rule for a document
// read from a fixed file instead of stdin.
import { anchoredFile, consume as consumeFile, readFileText } from '../../../lib/input-file.mjs';
import { GROUP_ID_RULE, parseGroupList } from './lib/group-id.mjs';
import { rowSuffix } from './lib/reference.mjs';
import { shellPath, slashPath } from '../../../lib/shell-path.mjs';
// Shared with the umbrella runtime too: one bounded read of a document on stdin.
import { readStdin, STDIN_IDLE_MS } from '../../../lib/stdin.mjs';

/** The exit-code table, named so no call site writes a bare integer. */
const EXIT = { OK: 0, REJECTED: 1, INTERNAL: 2 };

/** Every verb, with the module that implements it and the flags it accepts. */
const VERBS = {
  validate: { module: 'graph.mjs', flags: ['definition', 'overlay', 'profile', 'short'] },
  resolve: { module: 'graph.mjs', flags: ['definition', 'overlay', 'profile', 'short'] },
  diagram: { module: 'diagram.mjs', flags: ['definition', 'overlay', 'profile', 'out'] },
  // The name lookup the three verbs above do not do: they take paths, and a
  // run starts from a name. Read-only, and the name is optional — without it
  // the verb lists every workflow the project itself can run by name. The
  // overlays and the profile a run would add take part only in whether the
  // named workflow is a chain, so they need the name.
  locate: { module: 'locate.mjs', flags: ['name', 'overlay', 'profile', 'state'] },
  // The implementation phase's two bookkeeping moments, one call each. The
  // plan, as `sync-plan` takes it, because the executor also runs outside an
  // engine run; the work log and the state are found beside it. The entry file
  // is the one fixed place an entry is read from (`entryFileOf`).
  'wave-start': { module: 'plan-progress.mjs', flags: ['plan', 'wave', 'groups', 'state'] },
  'group-done': { module: 'plan-progress.mjs', flags: ['plan', 'groups', 'entry-file', 'state'] },
  // `--patch-file` names the one file a patch may be read from, beside the
  // state; it is a flag rather than a derived path so the call says what it
  // reads, and it is checked against that one place (`patchFileOf`).
  // `--host` is read at the freeze only, for the run's delegation record.
  // `--no-open` keeps the freeze from opening the dashboard (`openAfter`).
  // `--next` walks the run once the write has landed (`lib/closing-walk.mjs`).
  // `--based-on` is the digest of the state the caller decided on, from the verb
  // below: the write is refused when the state has changed since.
  'write-state': { module: 'state.mjs', flags: ['state', 'patch-file', 'host', 'no-open', 'next', 'based-on'] },
  'state-digest': { module: 'state-digest.mjs', flags: ['state'] },
  // The flags of `write-state`, and for the same reason: everything the verb
  // needs — the run directory, the `gates/` directory and the frozen graph — is
  // derived from the state file, so there is no second path a caller could get
  // wrong or point at another run.
  // `--node` (with `--reask`, or a question set in the patch file) has the
  // verb build the request itself, as `gate-brief --request` builds it, so
  // the document never passes through the caller.
  'gate-request': { module: 'gate.mjs', flags: ['state', 'patch-file', 'node', 'reask', 'choices'] },
  // A person's answer to a suspended gate, recorded by the module that wrote
  // its request. `--answer-file` names the answer file a driver writes in the
  // run's `gates/` (checked against that one place, `answerFileOf`); with no
  // flag the answer block comes as JSON on stdin.
  'gate-answer': { module: 'gate.mjs', flags: ['state', 'node', 'answer-file'] },
  // An edition's preparation before a gate of a kind it lists, which the gate's
  // brief names in its `prepare it:` line. Only an edition that prepares ships
  // the module; `--check` asks it to check what the preparation left.
  'gate-prepare': { module: 'gate-prepare.mjs', flags: ['state', 'node', 'check'] },
  // A gate's revise option, carried out. `--node` and `--option` because the
  // state records no "current" gate and no chosen option until this write
  // records it; the note travels in the patch file for `write-state`'s reason.
  'gate-revise': { module: 'revise.mjs', flags: ['state', 'node', 'option', 'patch-file'] },
  'ask-again': { module: 'ask-again.mjs', flags: ['state', 'choice', 'node', 'patch-file'] },
  // The run's base commit moved past work merged in from another branch, the
  // one write that changes it after the freeze. No patch file: the record is
  // built by the writer from the repository and the record it replaces, so
  // `--to` (a commit in place of the base rule) and `--reason` are all a
  // caller can say.
  'move-base': { module: 'move-base.mjs', flags: ['state', 'to', 'reason'] },
  // The result `update-branch` leaves for a caller to read. `--state` names the
  // run whose start commit it reports and, without `--result`, where the file
  // goes; `--result` is for a call that names its own place, with or without a
  // run. `--checks` is the test-suite runner's findings file, read before its
  // scratch directory goes. The draft's one file sits beside the result.
  'update-branch-result': { module: 'update-branch-result.mjs', flags: ['state', 'result', 'checks', 'patch-file'] },
  // Three flags, where the other two state verbs take one: the outbox root and
  // the dispatch id are not derivable from a run directory. They are the
  // dispatch's, not the run's, and the worker already holds both — its seed
  // hands them over under exactly these two spellings for the outbox verb it
  // publishes with.
  'run-complete': { module: 'complete.mjs', flags: ['state', 'outbox', 'dispatch-id', 'attribution-asked-by', 'json'] },
  // One of the two verbs that read a run and write nothing. One flag, for
  // `write-state`'s reason: the summaries it renders are found inside the
  // state file, so there is nothing else a caller could name
  // and therefore nothing else a caller could name wrongly. `--background`
  // frames the same items for a delegate writing for end users, who is to stay
  // consistent with them rather than carry them into its document.
  // `--node` prints the node's run context first, so an artifact writer
  // fetches both passages in one call.
  'prior-context': { module: 'prior-context.mjs', flags: ['state', 'background', 'node'] },
  // Read-only too: the run facts every delegate prompt carries. `--node`
  // because what a node owes is the node's, and the state records no
  // "current" one while a prompt is being composed.
  'run-context': { module: 'run-context.mjs', flags: ['state', 'node'] },
  // Never a mere read, whatever its name: it records a ready step's start and a gate that
  // passes by itself, and writes the session's conventions marker and the display's files.
  // `--read-only` leaves all of it out. The brief a node reads before it runs: `--node` for
  // `run-context`'s reason; nothing else is taken, because the definition,
  // its overlays, the guide and the conventions are all found from the run.
  'node-brief': { module: 'node-brief.mjs', flags: ['state', 'node', 'read-only'] },
  // The other verb that never writes state — only the panel beside it, a
  // display file. `--node` because a run has many gates and the
  // state records no "current" one while a question is being composed; the
  // gate is checked against the frozen graph, so a wrong id is refused rather
  // than rendered. One form flag at most: `--checkpoint` is the structured
  // checkpoint itself, which an editor panel or a cockpit reads; `--json` the
  // in-session picker projected from it, and `--picker` says which tool asks:
  // `rich` for one that shows option descriptions, `plain` for one that takes
  // labels only — the build rewrites the one into the other per tool;
  // `--request` the driven gate request, whole, so a driver composes nothing;
  // `--oneline` the one-line fallback that request's summary carries.
  // `--patch-file` carries the question set a running node asks inside
  // itself, from the one place a patch is read, so the request a driver
  // suspends on is built by the same verb a gate's is. `--choices` says how the
  // product choices still open are asked, since nothing is recorded by asking
  // to be told more or by going past one, so the state cannot say it.
  'gate-brief': { module: 'gate-brief.mjs', flags: ['state', 'node', 'oneline', 'json', 'picker', 'checkpoint', 'request', 'reask', 'patch-file', 'ask', 'note', 'details', 'choices', 'read-only'] },
  // One decision area of a brainstorm, rendered from the file it wrote, so a
  // convergence node pastes its questions instead of composing them. `--node`
  // for `gate-brief`'s reason, and because the file is found through that
  // node's `with:`; `--area` repeatable for the driven set, which may carry
  // only some areas. `--json` and `--picker` as in `gate-brief`; `--patch-file`
  // is the one place the set is written, so a driver hands it on unchanged.
  // `--check` asks only whether the file still matches its markdown, so a
  // corrected brainstorm is caught before the convergence asks from it.
  'area-brief': { module: 'area-brief.mjs', flags: ['state', 'node', 'area', 'json', 'picker', 'patch-file', 'ask', 'details', 'check'] },
  // A reviewer's findings, one question each, rendered from the list it wrote,
  // so a reviewing node pastes its questions instead of composing them.
  // `--findings-file` because the list is the reviewer's own artifact, named
  // by the node that dispatched it; `--patch-file` as in `area-brief`.
  'finding-brief': { module: 'finding-brief.mjs', flags: ['state', 'node', 'findings-file', 'patch-file'] },
  // Read-only as well, and asked first by every resume: whether the directory
  // holds a run this engine froze, and what it froze. One flag for the reason
  // the other state verbs take one, and `--no-open` for `write-state`'s. Without
  // `--state` it finds the runs waiting on a gate instead.
  'resume-check': { module: 'resume-check.mjs', flags: ['state', 'no-open'] },
  // Read-only as well: where a `workflow:` node's child run lives. `--node`
  // because a run may hold several such nodes; the rest — the parent's
  // directory, its definition and the project root — is found from the state,
  // so no driver composes the child's path by hand.
  'subrun-path': { module: 'subrun-path.mjs', flags: ['state', 'node'] },
  // The parent's whole hand-off in one call: it adopts the child that ended
  // and starts the next one, each step one write through the state writer.
  // `--at` is the wake-up line's stamp, accepted and recorded nowhere: no
  // write of the hand-off records a decision time.
  'subrun-handoff': { module: 'subrun-handoff.mjs', flags: ['state', 'node', 'at'] },
  // Context brought into the run from elsewhere, copied by the one script a
  // driven session can always run, never by a shell copy its permissions may
  // refuse. `--from` repeats, one source each; `--as` renames the one source,
  // so a document lands under the fixed name the steps after it read.
  import: { module: 'context-import.mjs', flags: ['state', 'to', 'from', 'as'] },
  // The plan, not the state file: the executor also runs outside an engine
  // run, and the page it draws again sits beside the plan either way. The
  // run's `html_output` switch is looked up from there when a run exists.
  'sync-plan': { module: 'plan-sync.mjs', flags: ['plan', 'state'] },
  // A run's document pages drawn from their markdown, or one document's page:
  // `--state` names the run, `--file` the document, both the document in that
  // run. Neither is the run's to derive from the other when a document is
  // drawn by itself, with no run around it.
  'draw-pages': { module: 'pages.mjs', flags: ['state', 'file'] },
  // The model and effort of an agent call, resolved once by the engine so a
  // fan-out copies the value. `--state` is optional: a skill run outside any
  // run reads the project's config.yml instead, with no workflow or node scope.
  'dispatch-model': { module: 'dispatch-model.mjs', flags: ['state', 'agent', 'node', 'tier', 'host'] },
  // What one verification cycle reviews, measured once. `--state` in a run,
  // `--task-path` with `--base` outside one; `--base` also stands in for the
  // base commit a run frozen before it was recorded lacks. The re-check pair
  // and `--refresh` are the cycle's other two moments.
  'review-brief': { module: 'review-brief.mjs', flags: ['state', 'task-path', 'base', 'cycle', 'recheck', 'fixed-issues', 'fix-scope', 'refresh'] },
  // Which browser scenarios a re-run runs again. The note and the changed files
  // are read from the run, never taken as flags: a caller has nothing to decide.
  'browser-scenarios': { module: 'browser-scenarios.mjs', flags: ['state', 'node'] },
  // The cycle's reviewer findings merged into the run's one numbered list.
  'findings-merge': { module: 'findings-merge.mjs', flags: ['state', 'task-path', 'cycle'] },
  // The project profile `init` detected, written into the project's
  // config.yml only when it has no `project:` key. The fields come on stdin,
  // or in the one profile file `--patch-file` names: there is no run, so it
  // sits beside config.yml (`profileFileOf`). `--fill` is init's update: an
  // existing key gets only the fields it lacks.
  'project-profile': { module: 'project-profile.mjs', flags: ['fill', 'patch-file'] },
  // A runner's two ends: its result, written by the runner through the one
  // place a patch is read from, and the node's next step, read from the run.
  // `--node` because the node is the one state records as running, and both
  // check it is; `--runner` names the loop, verification's or
  // implementation's; `--answered` says the node has just recorded the
  // answers to the decision the runner returned.
  'runner-result': { module: 'runner.mjs', flags: ['state', 'node', 'runner', 'patch-file'] },
  'runner-step': { module: 'runner.mjs', flags: ['state', 'node', 'runner', 'answered'] },
  // The agents a runner's loop sent, recorded before they act, so a resume
  // waits for one still out instead of sending a second onto its work.
  'in-flight': { module: 'runner.mjs', flags: ['state', 'node', 'runner', 'record', 'agents', 'ended'] },
  // A directory inside the project for a file read back later: the run's
  // `scratch/` with `--state`, else `.maister/scratch/`, either ignored by git.
  'scratch-dir': { module: 'scratch-dir.mjs', flags: ['for', 'state'] },
  // A section of the plugin's own Markdown, printed: what a session reads the
  // engine's rules through, never by opening a file outside the project.
  reference: { module: 'reference.mjs', flags: ['at'] },
};

/**
 * Each verb's whole invocation, printed after a usage error's own line so a
 * caller corrects every flag in one retry instead of meeting them one refusal
 * at a time. Required flags bare, optional ones in brackets, a repeatable one
 * followed by `…`, alternatives split by `|`, and what each takes in angle
 * brackets. Values a host build rewrites in prose (the picker profile, the
 * host) are spelled as placeholders here, so the line reads the same on both.
 */
const USAGE = {
  validate: '[--definition=<definition file>] [--overlay=<overlay file>…] [--profile=<name>] [--short], at least one of --definition and --overlay',
  resolve: '--definition=<definition file> [--overlay=<overlay file>…] [--profile=<name>] [--short]',
  diagram: '--definition=<definition file> [--overlay=<overlay file>…] [--profile=<name>] [--out=<file>]',
  locate: '[--name=<workflow name> [--overlay=<overlay file>…] [--profile=<name>] | --state=<state file>]',
  'wave-start': '--plan=<implementation-plan.md> --wave=<wave number> --groups=<id>[,<id>…] [--state=<orchestrator-state.yml>, for a plan outside the run\'s implementation folder]',
  'group-done': '--plan=<implementation-plan.md> --groups=<id>[,<id>…] --entry-file=<plan folder>/.work-log-entry.md [--state=<orchestrator-state.yml>, for a plan outside the run\'s implementation folder, the entry file then in that folder]',
  'write-state': `--state=<orchestrator-state.yml> [--patch-file=<patch file> | the patch as JSON on stdin] [--host=<${hostsText()}>, at the freeze] [--no-open] [--next] [--based-on=<digest state-digest printed>]`,
  'state-digest': '--state=<orchestrator-state.yml>',
  'gate-request': '--state=<orchestrator-state.yml> (--patch-file=<request file> | the request as JSON on stdin | --node=<gate or running node> (--reask=<revise option> | --patch-file=<the node\'s question set> | --choices=<ask, past or explained>, explained with --patch-file=<the explanations>))',
  'gate-answer': '--state=<orchestrator-state.yml> --node=<the suspended gate> (--answer-file=<gates/<node>.answer.<who>.yml> | the answer as JSON on stdin)',
  'gate-prepare': '--state=<orchestrator-state.yml> --node=<gate or running step> [--check]',
  'gate-revise': '--state=<orchestrator-state.yml> --node=<gate> --option=<revise option> [--patch-file=<note file> | the note as JSON on stdin]',
  'ask-again': '--state=<orchestrator-state.yml> [--choice=<settled choice> [--node=<its step>] (--patch-file=<who asked> | who asked as JSON on stdin)], --choice again for another of the same step in a driven run only',
  'move-base': '--state=<orchestrator-state.yml> [--to=<commit>] [--reason=<text>]',
  'update-branch-result': '[--state=<orchestrator-state.yml>] [--result=<result file>], at least one of them, [--checks=<findings file>] [--patch-file=<target dir>/.update-branch-draft.json | the draft as JSON on stdin]',
  'run-complete': '--state=<orchestrator-state.yml> [--outbox=<outbox root> --dispatch-id=<dispatch id>, in a dispatched run] [--attribution-asked-by=<project file>, when the project\'s own instructions ask for the attribution its commit message carries] [--json, a JSON line above the marker, for a driver]',
  'prior-context': '--state=<orchestrator-state.yml> [--background] [--node=<node>]',
  'run-context': '--state=<orchestrator-state.yml> --node=<node about to delegate>',
  'node-brief': '--state=<orchestrator-state.yml> --node=<node about to run> [--read-only]',
  'gate-brief': '--state=<orchestrator-state.yml> --node=<gate, held-approval or running node> [--oneline | --json [--picker=<rich or plain>] | --checkpoint | --request [--reask=<revise option>] | --ask [--picker=<rich or plain>] [--note=<revise option> | --details]] [--choices=<ask, past or explained>, with --ask, --json, --checkpoint or --request; explained, not with --checkpoint, with --patch-file=<the explanation>] [--patch-file=<the node\'s question set>, with --checkpoint, --request or --ask] [--read-only], not with --ask or --patch-file',
  'area-brief': '--state=<orchestrator-state.yml> --node=<convergence node> (--area=<area id> [--json [--picker=<rich or plain>] [--details, with --picker=rich] | --ask [--details]] | --patch-file=<patch file> [--area=<area id>…] | --check)',
  'finding-brief': '--state=<orchestrator-state.yml> --node=<reviewing node> --findings-file=<findings file in the run> [--patch-file=<patch file>]',
  'resume-check': '[--state=<orchestrator-state.yml>] [--no-open]',
  'subrun-path': '--state=<the parent\'s orchestrator-state.yml> --node=<its workflow: node>',
  'subrun-handoff': '--state=<the parent\'s orchestrator-state.yml> --node=<its workflow: node> [--at=<the wake-up line\'s at= stamp>]',
  import: '--state=<orchestrator-state.yml> --to=<folder of the run> --from=<file or directory>… [--as=<file or folder name>, with one --from]',
  'sync-plan': '--plan=<implementation-plan.md> [--state=<orchestrator-state.yml>, for a plan outside the run\'s implementation folder]',
  'draw-pages': '[--state=<orchestrator-state.yml>] [--file=<markdown document or explainer page>], at least one of them',
  'dispatch-model': `--agent=<name>[,<name>…] --host=<${hostsText()}> [--state=<orchestrator-state.yml> [--node=<node>]] [--tier=<light, standard or deep>]`,
  'review-brief': '(--state=<orchestrator-state.yml> | --task-path=<task directory> --base=<commit>) [--base=<commit>] [--cycle=<cycle number>] [--recheck=<tests-only or reviews> --fixed-issues=<id>[,<id>…] [--fix-scope=<path>[,<path>…]] | --recheck=fix --fix-scope=<path>[,<path>…] [--fixed-issues=<id>[,<id>…]] | --refresh]',
  'browser-scenarios': '--state=<orchestrator-state.yml> --node=<the browser checks\' node>',
  'findings-merge': '(--state=<orchestrator-state.yml> | --task-path=<task directory>) [--cycle=<cycle number>]',
  'project-profile': '[--patch-file=.maister/.project-profile.json | the profile as JSON on stdin] [--fill]',
  'runner-result': '--state=<orchestrator-state.yml> --node=<node the runner ran for> [--runner=<verification or implementation>] [--patch-file=<result file> | the result as JSON on stdin]',
  'runner-step': '--state=<orchestrator-state.yml> --node=<node running the loop> [--runner=<verification or implementation>] [--answered]',
  'in-flight': '--state=<orchestrator-state.yml> --node=<node whose loop sends the agents> [--runner=<verification or implementation>] (--record=<id>:<output>[,…] | --agents=<id>:<agent id>[,…] | --ended=<id>[,…])',
  'scratch-dir': '--for=<what it holds, a kebab label> [--state=<orchestrator-state.yml>]',
  reference: '--at=<file>[ § <heading>[ § <row>]]…',
};

/** This plugin's root, three levels above this file: what the edition check locates. */
const PLUGIN_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * The section that governs each moment a verb briefs or refuses, as
 * `<file> § <heading>`. A caller that reads the brief, or recovers from the
 * refusal, is told where its rules live instead of carrying them all in mind;
 * for a refusal the section is the one holding its recovery. The heading is a
 * heading's exact text, so the pointer is followed by a search, not a guess.
 *
 * Each file is named relative to the engine skill's directory rather than to
 * its `references/`, so a pointer can name the skill's own `SKILL.md` as well
 * as a reference; every reference pointer still prints the path it always did.
 *
 * `nodeBrief` is the one pointer that is not the last stdout paragraph:
 * `node-brief` prints it as a line of its header, before the node's section,
 * so the section a model reads last stays the node's own.
 */
const RULES = {
  gateBrief: ['references/gates.md', 'Before every gate — the gate brief'],
  gateRevise: ['references/gates.md', 'Revising at a gate'],
  areaBrief: ['references/in-node-questions.md', 'Decision areas from the brainstorm'],
  findingBrief: ['references/in-node-questions.md', 'Findings that need a decision'],
  writeRefused: ['references/writing-state.md', 'When a write is refused'],
  moveBaseRefused: ['references/verbs.md', 'Refusals'],
  completeRefused: ['references/writing-state.md', 'When run-complete refuses'],
  nodeBrief: ['references/node-conventions.md', 'Node conventions'],
  companion: ['references/writing-state.md', 'A missing page'],
};

/**
 * The line a top-level run's successful close prints on stderr under a
 * terminal driver: the wrap-up's six sections by name, in order, inline. A
 * session that skipped a pointer to them wrote a wrap-up without them; the
 * detail of each stays in writing-state.md § *Ending the run — the wrap-up*.
 */
const WRAP_UP = 'wrap-up sections: Done, Needs you, Follow-ups, Next, Files, Dashboard — one last message, these six labelled in this order and nothing else; a missing- line goes under Needs you in words, never raw';

/** The project's standard candidate store, whose `close` verb prints the lines a run's close carries. */
const CANDIDATES_SCRIPT = path.join(PLUGIN_ROOT, 'skills', 'standards-update', 'scripts', 'candidates.mjs');

/**
 * The lines about the standard candidates a closing run filed, as the store's
 * `close` verb prints them, for the wrap-up to carry as printed; and a warning
 * for each problem it names. The script is spawned rather than imported: the
 * engine relies on that verb's printed contract alone, never on the store's
 * code, and a store that cannot be read costs a warning, never the close. A run
 * whose task directory holds no candidates file prints nothing and spawns
 * nothing.
 */
function candidateLines(state) {
  const runDir = path.dirname(path.resolve(state));
  if (!fs.existsSync(path.join(runDir, 'standard-candidates.json'))) return { lines: [], warnings: [] };
  const tasks = path.dirname(path.dirname(runDir));
  const ran = spawnSync(process.execPath, [CANDIDATES_SCRIPT, 'close', `--run=${runDir}`, `--tasks=${tasks}`], { encoding: 'utf8', timeout: 60_000 });
  const said = (ran.stderr || '').split('\n').filter(line => line.trim() !== '');
  if (ran.error || ran.status !== 0) {
    const why = ran.error ? ran.error.message : said[0] ?? `exit ${ran.status}`;
    return { lines: [], warnings: [`the run's standard candidate lines could not be printed (${why}); its candidates are filed in the store all the same`] };
  }
  return { lines: (ran.stdout || '').split('\n').filter(line => line.trim() !== ''), warnings: said };
}

/** One pointer's value: the file's absolute path, then `§` and the heading. */
function rulesOf(moment, code = null) {
  const [file, heading] = RULES[moment];
  const at = path.join(PLUGIN_ROOT, 'skills/workflow-engine', file);
  return `${at} § ${heading}${moment === 'writeRefused' ? rowSuffix(at, heading, code) : ''}`;
}

/**
 * The pointer as a text form's last stdout paragraph: after the renderer's
 * own bytes, so a brief's budget covers the brief alone, never this line.
 */
function printRules(moment) {
  process.stdout.write(`\nrules: ${rulesOf(moment)}\n`);
}

/** The pointer as a refusal's stderr line: after its message, before any `warning:` line. */
function refuseRules(moment, code = null) {
  process.stderr.write(`rules: ${rulesOf(moment, code)}\n`);
}

/** The flags that may be given more than once; every other flag is single-valued. */
const REPEATABLE = new Set(['overlay', 'area', 'from', 'at', 'choice']);

/**
 * The picker profiles `gate-brief --json` renders: `rich` for a tool that shows
 * option descriptions and no previews, `plain` for one that takes labels only.
 */
const PICKERS = ['rich', 'plain'];

/** How `gate-brief --choices` asks the product choices still open: before the checkpoint whatever it recommends, not at all, or with an explanation. */
const CHOICE_WAYS = ['ask', 'past', 'explained'];

/** The flags that take no value: present means true. Every other flag needs one. */
const BOOLEAN = new Set(['oneline', 'json', 'checkpoint', 'request', 'background', 'refresh', 'answered', 'ask', 'details', 'no-open', 'fill', 'check', 'short', 'next', 'read-only']);

/**
 * The warning recorded for a definition that declares a format this build does
 * not know. It is a warning and not an error on purpose: a newer document must
 * render what is recognised and exit 0, so an older engine in a mixed fleet
 * degrades instead of blocking the operator.
 */
const NEWER_FORMAT = 'newer-format';

// ---------------------------------------------------------------------------
// argument parsing
// ---------------------------------------------------------------------------

/**
 * Both `--flag=value` and `--flag value` are accepted. The equals form is what
 * the documented invocation uses; the space form costs four lines and spares a
 * caller one more quoting rule to get wrong.
 *
 * Membership is asked with `Object.hasOwn` rather than `in`, here and at the
 * verb table: `in` walks the prototype chain, so `constructor` would answer as a
 * known verb and `--toString` as a known flag — and the invocation would fail
 * with a type error instead of the usage message it was owed.
 */
function parseArgs(argv) {
  let verb = null;
  askedVerb = null;
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      if (verb !== null) throw new UsageError(`unexpected argument "${arg}"`);
      verb = arg;
      askedVerb = arg;
      continue;
    }
    const at = arg.indexOf('=');
    const name = at < 0 ? arg.slice(2) : arg.slice(2, at);
    // `--help` asks for the usage, which `main` prints in place of running anything.
    if (name === 'help' && at < 0) {
      flags.help = true;
      continue;
    }
    if (BOOLEAN.has(name)) {
      if (at >= 0) throw new UsageError(`the flag --${name} takes no value`);
      if (Object.hasOwn(flags, name)) throw new UsageError(`the flag --${name} was given more than once`);
      flags[name] = true;
      continue;
    }
    let value = at < 0 ? undefined : arg.slice(at + 1);
    if (value === undefined) {
      value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        // A flag the named verb does not take is said so, rather than asked a value it could never use.
        if (verb !== null && Object.hasOwn(VERBS, verb) && !VERBS[verb].flags.includes(name)) {
          throw new UsageError(`the verb ${verb} takes no --${name} flag`);
        }
        throw new UsageError(`the flag --${name} needs a value, written --${name}=<value>`);
      }
      i++;
    }
    if (REPEATABLE.has(name)) (flags[name] ||= []).push(value);
    else if (Object.hasOwn(flags, name)) throw new UsageError(`the flag --${name} was given more than once`);
    else flags[name] = value;
  }
  return { verb, flags };
}

/** An invocation this entry point cannot act on. Always exit 2: nothing ran. */
class UsageError extends Error {}

/**
 * The verb the invocation named, kept as soon as it is read so a usage error
 * raised anywhere after — a flag's own value included — is followed by that
 * verb's whole usage line (`USAGE`).
 */
let askedVerb = null;

/** A usage line's document on stdin, beside the file that carries the same one: alone in brackets with it, or among other forms. */
const STDIN_CHOICE = /\[(--patch-file=(?:<[^<>]*>|[^\s|\]<])+) \| the [a-z-]+ as JSON on stdin\]/g;
const STDIN_FORM = / \| the [a-z-]+ as JSON on stdin/g;

/**
 * The verb's whole usage line, or null when the invocation named no known verb.
 * On a host told of the file route alone (`FILE_ONLY`) it names only the file.
 */
function usageLine(verb) {
  if (verb === null || !Object.hasOwn(USAGE, verb)) return null;
  const flags = FILE_ONLY ? USAGE[verb].replace(STDIN_CHOICE, '$1').replace(STDIN_FORM, '') : USAGE[verb];
  return `usage: workflow.mjs ${verb} ${flags}`;
}

function checkFlags(verb, flags) {
  const allowed = new Set(VERBS[verb].flags);
  for (const name of Object.keys(flags)) {
    if (!allowed.has(name)) throw new UsageError(`the verb ${verb} takes no --${name} flag`);
  }
}

// ---------------------------------------------------------------------------
// reading the inputs
// ---------------------------------------------------------------------------

/**
 * Read the definition and every overlay, keeping each rejection in the located
 * `{file, node, path, message}` shape. Reading is shared by three verbs so that
 * a malformed file is reported identically whichever one was asked for.
 */
function readSources(flags) {
  const errors = [];
  let definition = null;
  if (flags.definition) {
    definition = readDefinition(flags.definition);
    errors.push(...definition.errors);
  }
  const overlays = [];
  for (const file of flags.overlay || []) {
    const overlay = readDefinition(file);
    errors.push(...overlay.errors);
    overlays.push(overlay);
  }
  return { definition, overlays, errors: withEditionCause(errors) };
}

/**
 * A definition that does not exist is, with two editions enabled, most likely
 * one only the other edition ships: the loader drew this skill from one of
 * them and the workflow from the other. The missing-file message alone names
 * the symptom, so the collision is appended to it as the cause. Checked only
 * when a file is missing, so an ordinary read pays nothing for it.
 */
function withEditionCause(errors) {
  const missing = errors.filter(error => error.file && !fs.existsSync(error.file));
  if (!missing.length) return errors;
  const collision = editionCollision(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  if (!collision) return errors;
  return errors.map(error => (missing.includes(error)
    ? { ...error, message: `${error.message}. ${collision.message}` }
    : error));
}

/** The edition collision this session is in, or null; see `lib/editions.mjs`. */
function editionCollision(projectDir) {
  return findEditionCollision({ pluginRoot: PLUGIN_ROOT, projectDir });
}

/**
 * Whether the definition declares a format newer than this build knows. Only a
 * whole number above the known version degrades. An absent version is a
 * missing required key, and a malformed one — quoted, fractional, a word — is a
 * misspelling of the known grammar: both are the validator's findings to
 * report, never a reason to stop checking the document.
 */
function isNewerFormat(definition) {
  return isNewerVersion(definition?.doc?.version);
}

function report(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

// ---------------------------------------------------------------------------
// module loading
// ---------------------------------------------------------------------------

/**
 * Load the module a verb delegates to. A missing module is an internal failure
 * with a named cause on stderr — the one thing it must never be is silent.
 */
/** Whether `lib/<name>` ships in this edition of the plugin. */
function moduleAvailable(name) {
  return fs.existsSync(fileURLToPath(new URL(`./lib/${name}`, import.meta.url)));
}

/** The one message a driven run reads when it cannot suspend at a gate. */
const GATE_REQUEST_UNAVAILABLE = 'gate-request-unavailable: this edition of the plugin carries no gate module, so a driven run cannot suspend at a gate. Stop with RUN-FAILED: gate-request-unavailable; never ask in session and never take a default answer.';
/** What `gate-request` prints once the run is suspended: the instruction, then the last line of the turn. */
const GATE_REQUEST_END = 'end the turn now: make no other call, and print the next line as the last line of the turn, word for word';
const GATE_PENDING = 'GATE-PENDING: ';
/** The one message a driver's answer reads when this edition cannot record it. */
const GATE_ANSWER_UNAVAILABLE = 'gate-answer-unavailable: this edition of the plugin carries no gate module, so it cannot record an answer to a suspended gate. Stop with RUN-FAILED: gate-answer-unavailable; never edit the request file or the state by hand and never take a default answer.';

/** What a failed preparation tells the session to do, by where it ran: the gate is still asked and the step still closed, as with no edition. */
const GATE_PREPARE_FAILED_NEXT = {
  gate: 'nothing can be taken as prepared, so ask or request the gate as its brief says, with no preparation',
  step: "nothing can be taken as prepared, so write the step's closing patch as its brief says, with no preparation",
};

/** What `gate-prepare` answers in an edition that prepares no gate. */
const GATE_PREPARE_UNAVAILABLE = 'gate-prepare-unavailable: this edition of the plugin prepares no gate, so there is nothing to run; ask or request the gate as its brief says.';

async function loadModule(name) {
  const specifier = new URL(`./lib/${name}`, import.meta.url);
  // Resolved through `fileURLToPath` rather than `url.pathname`, which on
  // Windows yields a leading-slash path no `fs` call can stat.
  if (!fs.existsSync(fileURLToPath(specifier))) {
    throw new Error(`the module lib/${name} is not included in this edition of the plugin, so the verb cannot run`);
  }
  try {
    return await import(specifier.href);
  } catch (err) {
    throw new Error(`the module lib/${name} could not be loaded: ${err.message}`);
  }
}

/** The export a verb needs, or a named internal failure if the module lacks it. */
function entryOf(module, name, file) {
  if (typeof module[name] !== 'function') {
    throw new Error(`the module lib/${file} exports no ${name}(), so the verb cannot run`);
  }
  return module[name];
}

// ---------------------------------------------------------------------------
// the verbs
// ---------------------------------------------------------------------------

async function runValidate(flags) {
  if (!flags.definition && !(flags.overlay || []).length) {
    throw new UsageError('validate needs --definition and/or --overlay');
  }
  const sources = readSources(flags);
  if (sources.errors.length) {
    report({ ok: false, errors: sources.errors, warnings: [] });
    return EXIT.REJECTED;
  }

  // The degradation path. The v1 checks describe the v1 grammar, so applying
  // them to a document that declares a newer one would invent findings about
  // keys whose meaning this build does not know. A newer document is folded on
  // its structure alone and judged on that.
  //
  // "Judged on that" is the whole of it, and it is why this branch delegates
  // rather than answering on its own. The structural pass — required keys, the
  // shape of `nodes`, an overlay operation naming a node that does not exist —
  // still runs, still finds things, and used to find them only for `resolve`:
  // this verb returned ok without loading the graph module at all, so one file
  // got exit 0 here and exit 1 from the next verb the operator ran. The two
  // verbs now share one call, and there is exactly one place that decides.
  if (isNewerFormat(sources.definition)) {
    const module = await loadModule(VERBS.resolve.module);
    const resolve = entryOf(module, 'resolve', VERBS.resolve.module);
    const resolved = resolve({
      definition: sources.definition,
      overlays: sources.overlays,
      profile: flags.profile ?? null,
      degraded: [NEWER_FORMAT],
    });
    report(flags.short
      ? { ok: resolved.ok, errors: resolved.errors, warnings: [NEWER_FORMAT] }
      : {
        ok: resolved.ok,
        errors: resolved.errors,
        warnings: [NEWER_FORMAT],
        degraded: [NEWER_FORMAT],
      });
    return resolved.ok ? EXIT.OK : EXIT.REJECTED;
  }

  const module = await loadModule(VERBS.validate.module);
  const validate = entryOf(module, 'validate', VERBS.validate.module);
  // Two modes, decided here by what was supplied. With no --definition the
  // overlays are judged on their own shape and no base is ever looked for;
  // with one, the full resolution order applies on top.
  const result = validate({
    definition: sources.definition,
    overlays: sources.overlays,
    profile: flags.profile ?? null,
    mode: flags.definition ? 'resolved' : 'standalone',
  });
  // The subagents blocks a run of these files would read — the project's
  // config.yml, each overlay and every profile — judged here rather than in
  // the graph pass: none of it is graph data, and none of it stops a run, so
  // every finding is a warning, a refused block included.
  const subagents = await loadModule('subagents.mjs');
  const warnings = entryOf(subagents, 'subagentsWarnings', 'subagents.mjs')({
    project: entryOf(module, 'projectRoot', VERBS.validate.module)(),
    overlays: sources.overlays,
  });
  result.warnings.push(...warnings);
  // The project profile the freeze would copy, judged the same way: a bad
  // value is a warning, and the run starts with the field left out.
  const profile = await loadModule('project-profile.mjs');
  result.warnings.push(...entryOf(profile, 'projectProfile', 'project-profile.mjs')(entryOf(module, 'projectRoot', VERBS.validate.module)()).warnings);
  // The project's workflows block, for the workflow these files define: its
  // entry judged against the folded graph as the freeze would judge it, and
  // any entry naming no workflow. A warning each: the run drops the entry and
  // asks the gate as usual.
  if (flags.definition && sources.definition?.doc) {
    const config = await loadModule('workflow-config.mjs');
    result.warnings.push(...entryOf(config, 'workflowsWarnings', 'workflow-config.mjs')({
      project: entryOf(module, 'projectRoot', VERBS.validate.module)(),
      name: sources.definition.doc.name,
      definition: sources.definition,
      overlays: sources.overlays,
      profile: flags.profile ?? null,
    }));
  }
  report(flags.short ? { ok: result.ok, errors: result.errors, warnings: result.warnings } : result);
  return result.ok ? EXIT.OK : EXIT.REJECTED;
}

async function runResolve(flags) {
  if (!flags.definition) throw new UsageError('resolve needs --definition');
  const sources = readSources(flags);
  if (sources.errors.length) {
    report({ ok: false, errors: sources.errors, warnings: [] });
    return EXIT.REJECTED;
  }
  const module = await loadModule(VERBS.resolve.module);
  const resolve = entryOf(module, 'resolve', VERBS.resolve.module);
  const result = resolve({
    definition: sources.definition,
    overlays: sources.overlays,
    profile: flags.profile ?? null,
    degraded: isNewerFormat(sources.definition) ? [NEWER_FORMAT] : [],
  });
  if (flags.short && result.ok) {
    const { nodes, tracker_key: trackerKey, ...rest } = result;
    report(rest);
  } else {
    report(result);
  }
  return result.ok ? EXIT.OK : EXIT.REJECTED;
}

async function runDiagram(flags) {
  if (!flags.definition) throw new UsageError('diagram needs --definition');
  const sources = readSources(flags);
  if (sources.errors.length) {
    report({ ok: false, errors: sources.errors, warnings: [] });
    return EXIT.REJECTED;
  }
  const graph = await loadModule(VERBS.resolve.module);
  const resolve = entryOf(graph, 'resolve', VERBS.resolve.module);
  const resolved = resolve({
    definition: sources.definition,
    overlays: sources.overlays,
    profile: flags.profile ?? null,
    degraded: isNewerFormat(sources.definition) ? [NEWER_FORMAT] : [],
  });
  if (!resolved.ok) {
    report(resolved);
    return EXIT.REJECTED;
  }

  const module = await loadModule(VERBS.diagram.module);
  const render = entryOf(module, 'render', VERBS.diagram.module);
  const displayOf = entryOf(await loadModule('display.mjs'), 'displayOf', 'display.mjs');
  const { titles } = displayOf({ definition: sources.definition, overlays: sources.overlays, profile: flags.profile ?? null });
  const text = render(resolved, { titles });
  // stdout and --out carry the same bytes: the diagram is a pure function of
  // the resolved graph, and a golden test that compared two different renderings
  // would not be testing determinism at all.
  if (flags.out) {
    fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true });
    fs.writeFileSync(flags.out, text, 'utf8');
  } else {
    process.stdout.write(text);
  }
  return EXIT.OK;
}

/**
 * The entry check of the two verbs a start and a resume run first, `locate`
 * and `resume-check`: on a Node.js older than the engine needs, the
 * `RUN-FAILED: node-unavailable` marker on stdout, the install lines on
 * stderr, and true, so the verb exits 1 having read and written nothing
 * (`nodeUnavailable`). A marker, never a refusal code.
 */
async function nodeTooOld() {
  const { nodeUnavailable } = await loadModule(VERBS['resume-check'].module);
  const unavailable = nodeUnavailable();
  if (unavailable === null) return false;
  process.stdout.write(`${unavailable.marker}\n`);
  process.stderr.write(`${unavailable.message}\n`);
  return true;
}

/**
 * Find a workflow by the name it is run by, or list the project's own.
 *
 * Reported like `validate` — the whole JSON result on stdout, exit 1 when the
 * name finds nothing or finds a file that calls itself something else — so a
 * caller reads the reasons from the same place whatever the outcome.
 */
async function runLocate(flags) {
  if (await nodeTooOld()) return EXIT.REJECTED;
  if (!flags.name && ((flags.overlay || []).length || flags.profile)) {
    throw new UsageError('locate takes --overlay and --profile only with --name');
  }
  // A run answers from what it recorded, so nothing else may be named beside it.
  if (flags.state && flags.name) throw new UsageError('locate takes --state or --name, never both');
  const module = await loadModule(VERBS.locate.module);
  const find = entryOf(module, 'locate', VERBS.locate.module);
  const result = find({ name: flags.name ?? null, overlays: flags.overlay || [], profile: flags.profile ?? null, state: flags.state ?? null });
  report(result);
  return result.ok ? EXIT.OK : EXIT.REJECTED;
}

async function runWriteState(flags) {
  if (!flags.state) throw new UsageError('write-state needs --state');
  if (flags.host !== undefined && !HOSTS.includes(flags.host)) throw new UsageError(`--host is ${hostsText()}, not "${flags.host}"`);
  if (flags['based-on'] !== undefined && !(await loadModule(VERBS['state-digest'].module)).DIGEST.test(flags['based-on'])) {
    throw new UsageError(`--based-on is a digest as state-digest prints it, sha256: and 64 hex digits, not "${flags['based-on']}"`);
  }
  const module = await loadModule(VERBS['write-state'].module);
  const write = entryOf(module, 'writeState', VERBS['write-state'].module);
  // The verb that freezes a run and carries every write after it, so refusing
  // here refuses both a start and a resume — including a driven one, where the
  // session-start warning is never read. Before stdin, so nothing is written.
  if (refusedForEditions(module, flags)) return EXIT.REJECTED;
  const freezePlace = await freezePatchPlace(flags);
  const input = await readInput(flags, 'the patch', freezePlace);
  const result = write({ state: flags.state, patch: input.document, host: flags.host ?? null, basedOn: flags['based-on'] ?? null });
  // Only the freeze prints a banner, and a retried freeze prints none, so the
  // dashboard opens once per run start and never on a later write. It opens
  // before the banner prints, so the relay line tells what the opener did.
  if (result.ok && result.banner) result.banner = module.bannerAfterOpen(result.banner, await openAfter(flags));
  if (result.ok && result.picked) await addThen(result, flags.state);
  if (result.ok && result.reworked) await addChangeLines(result, flags.state);
  const code = reportWrite(result, input, 'writeRefused');
  // A choice to explain first: the walk would brief the gate with the plain
  // request, and the call printed above carries the explanations. An answer a
  // document does not say yet: the walk would ask a checkpoint that passes by
  // itself once it does, and the pick's `then:` line leads on after the correction.
  // A line of a change the answers may have finished: the question would still
  // say it is not, and `then:` leads on whether or not a reply is sent.
  const owed = (result.picked ?? []).some(each => each.lines.some(line => /^(?:correct|reply): /.test(line)));
  if (!result.ok || !flags.next || result.explain || owed || result.held || Object.hasOwn(input.document, 'workflow')) {
    if (result.ok && result.next) printNext(result.next);
    return code;
  }
  await walkAndPrint(flags.state, result.next ?? null);
  return code;
}

/** `state-digest` prints the digest of the state file's bytes as its one stdout line. */
async function runStateDigest(flags) {
  if (!flags.state) throw new UsageError('state-digest needs --state');
  const digest = entryOf(await loadModule(VERBS['state-digest'].module), 'stateDigest', VERBS['state-digest'].module);
  const result = digest({ state: flags.state });
  if (!result.ok) {
    for (const reason of result.errors) process.stderr.write(`${reason.message}\n`);
    return EXIT.REJECTED;
  }
  process.stdout.write(`${result.digest}\n`);
  return EXIT.OK;
}

/**
 * The `then:` line of each checkpoint a write recorded a pick at (`thenLine`
 * in `lib/node-brief.mjs`), set on that pick's entry. A checkpoint with a
 * choice to explain first has the explained request's line instead. A line that
 * cannot be built is left out: the write has landed.
 */
async function addThen(result, state) {
  try {
    const thenLine = entryOf(await loadModule('node-brief.mjs'), 'thenLine', 'node-brief.mjs');
    const explained = new Set((result.explain ?? []).map(each => each.gate));
    for (const each of result.picked) if (each.gate !== null && !explained.has(each.gate)) each.then = thenLine({ state, gate: each.gate });
  } catch {
    // The pick's own lines still print.
  }
}

/**
 * The lines of each change to a question set a write recorded (`changeLines`
 * in `lib/node-brief.mjs`), set as `changeLines`: the step is running, so no
 * brief follows that would ask it to work on them.
 */
async function addChangeLines(result, state) {
  try {
    const changeLines = entryOf(await loadModule('node-brief.mjs'), 'changeLines', 'node-brief.mjs');
    result.changeLines = result.reworked.flatMap(node => changeLines({ state, node }));
  } catch (err) {
    process.stderr.write(`warning: the lines of the change could not be printed (${err.message}); node-brief prints them\n`);
  }
}

/**
 * The walk after a landed write (`lib/closing-walk.mjs`), printed: the
 * closing paragraph of `write-state --next` and of `subrun-handoff`. `today`
 * is the `next:` line the write alone gives, or null. The write has landed, so
 * nothing here moves the exit code: the walk reports what it could not do as a
 * warning, and a walk that could not run at all leaves `today`'s line.
 */
async function walkAndPrint(state, today) {
  try {
    const walk = entryOf(await loadModule('closing-walk.mjs'), 'closingWalk', 'closing-walk.mjs');
    printWalk(walk({ state, rules: rulesOf('nodeBrief'), today }));
  } catch (err) {
    process.stderr.write(`warning: the walk after the write stopped (${err.message}); nothing after the lines above was walked or briefed\n`);
    if (today) printNext(today);
  }
}

/**
 * What the walk after a closing write found: its warnings on stderr; on
 * stdout a blank line, the walk's lines and its one `next:` line — the step
 * whose brief follows, or the line `printNext` prints — then, when a brief
 * follows, a blank line and the brief. A walk that found nothing to print
 * adds nothing, not even the blank line.
 */
function printWalk({ lines, next, brief, warnings }) {
  for (const warning of warnings) process.stderr.write(`${warning}\n`);
  const announced = brief === null ? (next ? nextLine(next) : null) : `next: ${next.id} (${next.title}) — its brief follows`;
  const block = announced === null ? lines : [...lines, announced];
  if (block.length) process.stdout.write(`\n${block.join('\n')}\n`);
  if (brief !== null) process.stdout.write(`\n${brief}`);
}

/**
 * The last stdout paragraph of a write that completed or skipped a node: the
 * node due next, which the session briefs before anything else, or, with
 * nothing left or a checkpoint answered with a stop, the closing patch and the
 * close. A write that leaves nothing
 * due while the run is not done — a step waiting on its child run — has none.
 */
function printNext(next) {
  process.stdout.write(`\n${nextLine(next)}\n`);
}

/** The `next:` line itself, as `printNext` prints it. */
function nextLine(next) {
  // A step held back by a gate's missing answer: the writer's own line, which names no step as next.
  if (next.unanswered) return next.unanswered.line;
  // A checkpoint answered with a change that is not applied yet.
  if (next.revise) return next.revise.line;
  return next.stop
    ? `next: none — ${next.stop} was answered with a stop: write the closing patch with task.status stopped and every node not yet run stopped, then run run-complete`
    : next.id === null
      ? 'next: none — write the closing patch with task.status, then run run-complete'
      : `next: ${next.id} (${next.title}) — run node-brief for it`;
}

/**
 * Open the run's dashboard after the freeze or an accepted resume check, unless
 * `--no-open` or the environment opts out (`open-dashboard.mjs`). The state is
 * read as it now stands; a run that opens nothing prints nothing, and an opener
 * that did not start is one `warning:` line naming the page, the exit code
 * unmoved. Resolves to `'opened'`, `'failed'`, or null when nothing was opened.
 */
async function openAfter(flags) {
  if (flags['no-open']) return null;
  const opener = await loadModule('open-dashboard.mjs');
  if (opener.optedOut()) return null;
  const { parse } = await loadModule('state-read.mjs');
  let doc;
  try {
    doc = parse(fs.readFileSync(flags.state, 'utf8'));
  } catch {
    return null;
  }
  const file = opener.dashboardToOpen(doc, path.dirname(path.resolve(flags.state)));
  if (file === null) return null;
  const reason = await opener.openDashboard(file);
  if (reason === null) return 'opened';
  process.stderr.write(`warning: the dashboard did not open (${reason}); open ${file} in a browser\n`);
  return 'failed';
}

/** `edition-collision` for a verb that writes state, reported before anything is read. */
function refusedForEditions(module, flags) {
  const collision = editionCollision(process.env.CLAUDE_PROJECT_DIR
    || (typeof module.projectRootOf === 'function' ? module.projectRootOf(path.dirname(path.resolve(flags.state))) : null));
  if (!collision) return false;
  process.stderr.write(`edition-collision: ${collision.message}\n`);
  return true;
}

/**
 * Send a run back from a gate by one of its revise options.
 *
 * Reported exactly like `write-state`, because it is one: the changed paths on
 * stdout, the refusal on stderr with its code first, the patch file kept on a
 * refusal and consumed once the write lands. One line follows the paths, after
 * a blank line, naming what was reset — the next node to run is the rerun one.
 */
async function runGateRevise(flags) {
  if (!flags.state) throw new UsageError('gate-revise needs --state');
  if (!flags.node) throw new UsageError('gate-revise needs --node');
  if (!flags.option) throw new UsageError('gate-revise needs --option');
  const state = await loadModule(VERBS['write-state'].module);
  if (refusedForEditions(state, flags)) return EXIT.REJECTED;
  const input = await readInput(flags, 'the revise note');
  const module = await loadModule(VERBS['gate-revise'].module);
  const revise = entryOf(module, 'gateRevise', VERBS['gate-revise'].module);
  const result = revise({ state: flags.state, node: flags.node, option: flags.option, input: input.document });
  const code = reportWrite(result, input, 'gateRevise');
  if (result.ok && result.revision) {
    const { gate, reruns, revision, ceiling, reset } = result.revision;
    process.stdout.write(`\nrevised: ${gate} reruns=${reruns} revision=${revision}/${ceiling} reset=${reset.join(',')}\n`);
    printRules('gateRevise');
  }
  return code;
}

/**
 * List the run's settled choices, or take a person's answer back so that it is
 * asked again (`lib/ask-again.mjs`): the result as one JSON object, or the
 * refusal on stderr. In a terminal one choice is opened at a time.
 */
async function runAskAgain(flags) {
  if (!flags.state) throw new UsageError('ask-again needs --state');
  const state = await loadModule(VERBS['write-state'].module);
  if (refusedForEditions(state, flags)) return EXIT.REJECTED;
  const input = flags.choice === undefined ? null : await readInput(flags, 'who asked');
  if (flags.choice?.length > 1 && input.document?.words !== undefined) throw new UsageError('ask-again takes one --choice in a terminal: a person is asked one choice again at a time');
  const ask = entryOf(await loadModule(VERBS['ask-again'].module), 'askAgain', VERBS['ask-again'].module);
  const result = ask({ state: flags.state, choices: flags.choice ?? [], node: flags.node ?? null, input: input?.document ?? null });
  if (!result.ok) {
    for (const reason of result.errors) process.stderr.write(`${reason.message}\n`);
    return EXIT.REJECTED;
  }
  const { warnings = [], ...printed } = result;
  for (const warning of warnings) process.stderr.write(`warning: ${warning}\n`);
  report(printed);
  if (input !== null) consume(input);
  return EXIT.OK;
}

/**
 * Move the run's base commit past work merged in from another branch.
 *
 * Reported like `write-state`, because it is one write: the changed paths on
 * stdout, then a blank line and the `moved:` line naming the old base, the new
 * one and the rule that chose it; a refusal on stderr with its code first and
 * the rules pointer after it. A target that is the base already writes
 * nothing and prints one `unchanged:` line instead.
 */
async function runMoveBase(flags) {
  if (!flags.state) throw new UsageError('move-base needs --state');
  const state = await loadModule(VERBS['write-state'].module);
  if (refusedForEditions(state, flags)) return EXIT.REJECTED;
  const module = await loadModule(VERBS['move-base'].module);
  const move = entryOf(module, 'moveBase', VERBS['move-base'].module);
  const result = move({ state: flags.state, to: flags.to ?? null, reason: flags.reason ?? null });
  if (result.ok && result.unchanged) {
    process.stdout.write(`unchanged: ${result.unchanged.base} (${result.unchanged.rule})\n`);
    return EXIT.OK;
  }
  // A refusal of the move itself has its row beside the verb's; one the writer
  // raised while landing the move has its row in the writer's table.
  const own = !result.ok && (result.errors || []).every(error => String(error.code).startsWith('move-base-'));
  const code = reportWrite(result, { file: null }, own ? 'moveBaseRefused' : 'writeRefused');
  if (result.ok && result.move) {
    const { from, to, rule } = result.move;
    process.stdout.write(`\nmoved: ${from} → ${to} (${rule})\n`);
  }
  return code;
}

/**
 * Write the result `update-branch` leaves. Reported like `runner-result`: the
 * written file and the document as JSON on stdout, a refusal's code first on
 * stderr at exit 1 with the draft file kept for correcting, and the draft file
 * deleted once the result landed. The draft comes on stdin or from the one
 * file beside the result (`DRAFT_FILE`). Without a run the project root is the
 * working directory, as for `review-brief --task-path`.
 */
async function runUpdateBranchResult(flags) {
  if (flags.state === undefined && flags.result === undefined) {
    throw new UsageError('update-branch-result needs --state (the run\'s orchestrator-state.yml), --result (the file to write), or both');
  }
  const module = await loadModule(VERBS['update-branch-result'].module);
  const target = entryOf(module, 'targetOf', VERBS['update-branch-result'].module)({ state: flags.state ?? null, result: flags.result ?? null });
  const expected = path.join(path.dirname(target), module.DRAFT_FILE);
  const fileOf = given => anchoredFile({
    given: given['patch-file'],
    expected,
    noun: 'the draft file',
    beside: 'beside the result it becomes',
    Usage: UsageError,
  });
  const input = await readInput(flags, 'the update-branch draft', { fileOf, place: expected });
  const write = entryOf(module, 'updateBranchResult', VERBS['update-branch-result'].module);
  const result = write({ state: flags.state ?? null, result: flags.result ?? null, checks: flags.checks ?? null, draft: input.document });
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    return EXIT.REJECTED;
  }
  consume(input);
  report({ file: result.file, result: result.document });
  return EXIT.OK;
}

/**
 * The report every state write shares: changed paths, then its notes and
 * warnings, then the exit code. `rules` names the moment whose section a
 * refusal points at.
 */
function reportWrite(result, input, rules) {
  // The freeze's startup banner comes first, then a blank line, then the changed
  // paths: a banner after some forty paths sat in a collapsed tool result where
  // nobody read it. A caller after the paths skips to the first blank line.
  if (result.banner) process.stdout.write(`${result.banner}\n`);
  for (const changed of result.changed || []) process.stdout.write(`${changed}\n`);
  // The classing write's remainder, after a blank line as a revise's line is:
  // the question ids the node still asks, or `none` when the writer settled
  // every one. Only a write that sent a question set has one.
  if (result.ok && Array.isArray(result.asking)) {
    process.stdout.write(`\nask: ${result.asking.length ? result.asking.join(' ') : 'none'}\n`);
  }
  // The pages the nodes this write completed owe that its draw did not leave
  // on disk, after one blank line, one per line, then the `rules:` line naming
  // their recovery. On stdout and never stderr: the write landed, and each
  // line asks for a page, not for a different write.
  const missing = result.ok && Array.isArray(result.companionMissing) ? result.companionMissing : [];
  if (missing.length) {
    process.stdout.write('\n');
    for (const { node, path: file } of missing) process.stdout.write(`companion-missing: ${node} ${file}\n`);
    // The recovery, in the same paragraph: the lines name the pages, the section how to draw them.
    process.stdout.write(`rules: ${rulesOf('companion')}\n`);
  }
  // The check on a closing step's documents (`documentCheck` in the state
  // writer): one warning line each and the mend once, on stdout before
  // anything the walk prints. The write landed, and the exit code does not move.
  if (result.ok && result.documentOpening?.lines?.length) {
    process.stdout.write('\n');
    for (const line of result.documentOpening.lines) process.stdout.write(`${line}\n`);
  }
  // The answers to open choices this write recorded: what each says to correct,
  // and for a checkpoint's pick the call that goes on, once per checkpoint, after its last pick.
  if (result.ok && Array.isArray(result.picked) && result.picked.length) {
    process.stdout.write('\n');
    result.picked.forEach((each, index) => {
      for (const line of each.lines) process.stdout.write(`${line}\n`);
      const last = !result.picked.slice(index + 1).some(other => other.gate === each.gate);
      if (last && each.then) process.stdout.write(`${each.then}\n`);
    });
  }
  // The choices a driver's answer asks about first, then the one request that
  // explains them, after what its picks say.
  if (result.ok && Array.isArray(result.explain) && result.explain.length) {
    if (!result.picked?.length) process.stdout.write('\n');
    for (const line of result.explain.flatMap(each => each.lines)) process.stdout.write(`${line}\n`);
  }
  // What an answer to a choice opened again leaves to correct, then what the run still waits on.
  const again = result.ok ? [...(result.reanswered ?? []), ...(result.held ? [`open: ${result.held}`] : [])] : [];
  if (again.length) process.stdout.write(`\n${again.join('\n')}\n`);
  // What a person asked to change in the whole question set, line by line, with how to reply.
  if (result.ok && result.changeLines?.length) process.stdout.write(`\n${result.changeLines.join('\n')}\n`);
  // A warning is not a refusal and must not read like one: the refusal contract
  // puts the code as the first stderr token, so these lines open with `warning:`
  // and name what did not happen. The dashboard is a projection of a write that
  // already landed, so the exit code does not move.
  for (const warning of result.warnings || []) {
    process.stderr.write(`warning: ${warning.file ?? 'dashboard-data.js'} was not written (${warning.code}: ${warning.message});`
      + ' the state write is unaffected\n');
  }
  // Clock fields a patch carried are dropped, never refused: a refusal would
  // stop a driver mid-run over a value the writer supplies anyway.
  // `attempt` and `reruns` are the writer's too, but no clock fills them: a
  // revise sets the one and the freeze the other, and the note says so.
  const owned = (result.ignored || []).filter(field => /\.(?:attempt|reruns)$/.test(field));
  // `policy_hash` is the writer's as well, and no clock fills it either.
  const policyHash = (result.ignored || []).filter(field => field === 'orchestrator.policy_hash');
  // A node's `dir` is the freeze's, copied from the definition, once recorded.
  const frozenDirs = (result.ignored || []).filter(field => /^workflow\.nodes\.[^.]+\.dir$/.test(field));
  const askedAgain = (result.ignored || []).filter(field => /\.asked_again$/.test(field));
  const clocked = (result.ignored || []).filter(field => !owned.includes(field) && !policyHash.includes(field)
    && !frozenDirs.includes(field) && !askedAgain.includes(field));
  if (clocked.length) {
    process.stderr.write(`note: ignored the supplied ${clocked.join(', ')}; the writer stamps these from its own clock\n`);
  }
  if (owned.length) {
    process.stderr.write(`note: ignored the supplied ${owned.join(', ')}; the freeze records reruns and a revise counts attempts,`
      + ' so no patch sets either\n');
  }
  if (frozenDirs.length) {
    process.stderr.write(`note: ignored the supplied ${frozenDirs.join(', ')}; the freeze records a node's dir from its`
      + ' definition, so no patch changes it\n');
  }
  if (askedAgain.length) {
    process.stderr.write(`note: ignored the supplied ${askedAgain.join(', ')}; it counts the times a checkpoint was asked again`
      + ' with nothing revised, so no patch sets it\n');
  }
  if (policyHash.length) {
    process.stderr.write('note: ignored the supplied orchestrator.policy_hash; the freeze records it from the policy it applied,'
      + ' so no patch sets it\n');
  }
  // A writer-owned value dropped for a reason of its own: the writer returns
  // the sentence, and it is printed here as written.
  for (const note of result.notes || []) process.stderr.write(`note: ${note}\n`);
  // The autonomy policy's own warnings and the skip-guard rule's, each a code
  // string: a refused policy file leaves the run on the built-in default, and a
  // gate recorded skipped that the rule asks is written as sent, so each is a
  // warning and never a refusal, and the exit code does not move.
  for (const code of result.writeWarnings || []) process.stderr.write(`warning: ${code}\n`);
  // A value the node's definition does not declare is written, never refused,
  // because nothing reads one: no guard and no `${…}` reference may name it.
  // Which is also why it is worth a line — a name meant to be declared, or
  // misspelled, is otherwise a value nobody ever notices is ignored.
  if (result.undeclared?.length) {
    process.stderr.write(`warning: wrote ${result.undeclared.join(', ')}, which the definition does not declare among`
      + ' the node\'s outputs; the write landed, and no guard or ${…} reference reads an undeclared value\n');
  }
  if (result.ok) {
    consume(input);
    return EXIT.OK;
  }
  // A refusal is exit 1 and no rename happened: the state file on disk is
  // exactly what it was before the invocation.
  for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  refuseRules(rules, (result.errors || [])[0]?.code ?? null);
  return EXIT.REJECTED;
}

/**
 * Write the gate request file and regenerate the gate index.
 *
 * Reported like `write-state` — the files written, one per line, and the
 * refusal message on stderr with the code as its first token — because a caller
 * that has learned one of these two verbs has learned both. It reports the
 * state file among them: the pending marker is written inside this verb, not by
 * a second call, because the run is pending from the moment the request file
 * lands and a second shell call against a pending run is denied. After the
 * files it prints the turn's end: one instruction line, then the exact line
 * the turn ends on, `GATE-PENDING: <node>`, so the session copies it rather
 * than looking for it.
 */
async function runGateRequest(flags) {
  if (!flags.state) throw new UsageError('gate-request needs --state');
  if (flags.reask !== undefined && flags.node === undefined) {
    throw new UsageError('gate-request takes --reask only with --node: it builds the request a revise without its note is asked again with');
  }
  if (flags.choices !== undefined && flags.node === undefined) {
    throw new UsageError('gate-request takes --choices only with --node: it says how the request built here asks the product choices open at the gate');
  }
  const input = flags.node === undefined ? await readInput(flags, 'the request document') : await builtRequest(flags);
  if (input === null) return EXIT.REJECTED;
  // A gate its guard skips is refused before anything else, in every edition:
  // the skip is the write a run makes there, never a suspension. Nothing is
  // written and the request file is kept.
  const briefing = await loadModule(VERBS['gate-brief'].module);
  const skipped = entryOf(briefing, 'requestGuardRefusal', VERBS['gate-brief'].module)({
    state: flags.state,
    node: input.document !== null && typeof input.document === 'object' ? input.document.node : undefined,
  });
  if (skipped) {
    for (const reason of skipped.errors) process.stderr.write(`${reason.message}\n`);
    return EXIT.REJECTED;
  }
  // A key a document sent under the question tool's own spelling is read as
  // the key a request carries, with a note: no retry for a spelling.
  const keyed = entryOf(briefing, 'withRequestKeys', VERBS['gate-brief'].module)({ request: input.document });
  input.document = keyed.request;
  for (const note of keyed.notes) process.stderr.write(`note: ${note}\n`);
  // Every option says what choosing it does, from the frozen definition: a
  // request built here carries that already, one sent as a document need not.
  input.document = entryOf(briefing, 'withOptionEffects', VERBS['gate-brief'].module)({ state: flags.state, request: input.document });
  // An edition without the gate module cannot suspend a run at all. That is
  // answered by name rather than as the internal failure a missing import
  // otherwise is, because a driven run reaching it has one right response and
  // workers left to infer it chose differently: stop, never ask in session and
  // never take a default. Nothing is written and the patch file is kept.
  if (!moduleAvailable(VERBS['gate-request'].module)) {
    process.stderr.write(`${GATE_REQUEST_UNAVAILABLE}\n`);
    return EXIT.REJECTED;
  }
  const module = await loadModule(VERBS['gate-request'].module);
  const write = entryOf(module, 'gateRequest', VERBS['gate-request'].module);
  const result = write({ state: flags.state, request: input.document });
  for (const written of result.changed || []) process.stdout.write(`${written}\n`);
  if (result.ok) {
    consume(input);
    process.stdout.write(`${GATE_REQUEST_END}\n${GATE_PENDING}${input.document.node}\n`);
    return EXIT.OK;
  }
  for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  return EXIT.REJECTED;
}

/**
 * A person's answer to the suspended gate `--node`, recorded by the gate
 * module: the answer file the driver wrote in the run's `gates/`, or the answer
 * as JSON on stdin, its block shaped as `GATE_ANSWER` in
 * `lib/interface-shapes.mjs`, with its provenance beside it. An edition
 * without the module refuses by name before reading the answer, so nothing is
 * read or written and the answer file is kept: the one right response is to
 * stop, never to fold the answer by hand.
 */
async function runGateAnswer(flags) {
  if (!flags.state) throw new UsageError('gate-answer needs --state');
  if (flags.node === undefined || flags.node === true || flags.node === '') throw new UsageError('gate-answer needs --node, the suspended gate the answer is for');
  const answerFile = flags['answer-file'] === undefined ? null : answerFileOf(flags);
  if (!moduleAvailable(VERBS['gate-answer'].module)) {
    process.stderr.write(`${GATE_ANSWER_UNAVAILABLE}\n`);
    return EXIT.REJECTED;
  }
  const answer = answerFile === null ? (await readInput(flags, 'the answer')).document : null;
  const module = await loadModule(VERBS['gate-answer'].module);
  const record = entryOf(module, 'gateAnswer', VERBS['gate-answer'].module);
  const result = record({ state: flags.state, node: flags.node, answerFile, answer });
  for (const written of result.changed || []) process.stdout.write(`${written}\n`);
  if (result.ok) return EXIT.OK;
  for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  return EXIT.REJECTED;
}

/**
 * The answer file `gate-answer` reads: one the driver wrote in the run's
 * `gates/`, named `<node>.answer.<who>.yml` for the gate `--node` names, a
 * regular file, not a link. No other path is read.
 */
function answerFileOf(flags) {
  const given = flags['answer-file'];
  if (typeof given !== 'string' || given === '') throw new UsageError('gate-answer takes --answer-file=<the answer file>, or the answer as JSON on stdin');
  const gates = path.join(path.dirname(path.resolve(flags.state)), 'gates');
  const resolved = path.resolve(given);
  const name = path.basename(resolved);
  const prefix = `${flags.node}.answer.`;
  if (given.split(/[\\/]/).includes('..') || path.dirname(resolved) !== gates || !name.startsWith(prefix) || !name.endsWith('.yml') || name.length <= prefix.length + 4) {
    throw new UsageError(`the answer file must be ${path.join(gates, `${flags.node}.answer.<who>.yml`)}, the file the driver wrote for this gate, and was ${given}`);
  }
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch (err) {
    throw new UsageError(`the answer file ${resolved} could not be read: ${err.message}`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new UsageError(`the answer file ${resolved} is not a regular file`);
  return resolved;
}

/**
 * `gate-request --node`: the request `gate-brief --request` prints, built in
 * this process with the same render, warnings and panel, as `{document, file}`
 * — the document as a parse of the printed JSON yields it, so the gate module
 * writes the bytes the two-call form writes. `file` is the patch file when it
 * holds the node's question set or the explanations of `--choices=explained`,
 * deleted once the request lands, as the two-call form's patch file is. A
 * refusal of the brief is reported as
 * `gate-brief` reports it and returns null: nothing is written, the set kept.
 */
async function builtRequest(flags) {
  let questions;
  let file = null;
  const explanations = explanationIn(flags, 'request', 'gate-request');
  if (explanations !== null) file = patchFileOf(flags);
  else if (flags['patch-file'] !== undefined) {
    if (flags.reask !== undefined) {
      throw new UsageError('gate-request takes --reask or --patch-file, not both: --reask asks a gate again for the note its revise lacked, and a question set asked again in a new attempt takes --patch-file alone');
    }
    file = patchFileOf(flags);
    questions = parseDocument(readFileText(file, 'the question set', UsageError), 'the question set in the patch file');
  }
  const module = await loadModule(VERBS['gate-brief'].module);
  questions ??= entryOf(module, 'keepSetAt', VERBS['gate-brief'].module)(flags.state, flags.node);
  const render = entryOf(module, 'gateBrief', VERBS['gate-brief'].module);
  const result = render({ state: flags.state, node: flags.node, form: 'request', picker: 'rich', reask: flags.reask, questions, choices: flags.choices, explanations });
  if (!result.ok) for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning.message ?? warning}\n`);
  if (!result.ok) return null;
  if (result.panel) await publishPanel(flags.state, result.panel);
  return { document: JSON.parse(JSON.stringify(result.request)), file };
}

/**
 * `gate-prepare`: an edition's preparation before a gate, or before a running
 * step closes, which the node's brief names only when the edition lists the
 * gate's kind or the step in `lib/gate-prepare.json`. The edition's module prints what the session does
 * and, with `--check`, checks what that left; the engine passes the run, the
 * node and which of the two it is (`at`), and records nothing. The module is
 * handed only a gate whose kind the edition lists or a running step it lists: any other `--state` or `--node` is
 * refused by name before the module is loaded. An edition without the module is answered by
 * name, with nothing written: there is nothing to prepare, and the gate is
 * asked or requested as its brief says.
 */
async function runGatePrepare(flags) {
  if (!flags.state) throw new UsageError('gate-prepare needs --state');
  if (!flags.node) throw new UsageError('gate-prepare needs --node');
  if (!moduleAvailable(VERBS['gate-prepare'].module)) {
    process.stderr.write(`${GATE_PREPARE_UNAVAILABLE}\n`);
    return EXIT.REJECTED;
  }
  // The run, the node and the gate's kind or the step's status are checked before the edition sees any.
  const preparation = await loadModule('gate-preparation.mjs');
  const target = preparation.gatePrepareTarget({ state: flags.state, node: flags.node });
  if (!target.ok) {
    for (const reason of target.errors) process.stderr.write(`${reason.message}\n`);
    return EXIT.REJECTED;
  }
  // A broken edition never stops a gate or a step: a module that cannot be loaded, throws
  // or answers no object is one refusal, and the gate is asked or the step closed as its brief says.
  // The failure is carried as a refusal result, reported below as the module's
  // own refusals are, so the module's refusals are traced under this verb too.
  const failedNext = GATE_PREPARE_FAILED_NEXT[target.at];
  let result;
  try {
    const module = await loadModule(VERBS['gate-prepare'].module);
    const prepare = entryOf(module, 'gatePrepare', VERBS['gate-prepare'].module);
    result = await prepare({ state: flags.state, node: flags.node, check: flags.check === true, at: target.at });
  } catch (err) {
    result = { ok: false, errors: [{ code: 'gate-prepare-failed', message: `gate-prepare-failed: the edition's preparation failed (${err?.message ?? err}); ${failedNext}` }] };
  }
  if (result === null || typeof result !== 'object' || Array.isArray(result)) {
    process.stderr.write(`gate-prepare-failed: the edition's preparation answered ${result === null ? 'null' : Array.isArray(result) ? 'a list' : typeof result}, not the object it owes; ${failedNext}\n`);
    return EXIT.REJECTED;
  }
  const listOf = value => (Array.isArray(value) ? value : []);
  for (const line of listOf(result.lines)) process.stdout.write(`${line}\n`);
  for (const warning of listOf(result.warnings)) process.stderr.write(`warning: ${warning?.message ?? warning}\n`);
  if (result.ok) return EXIT.OK;
  for (const reason of listOf(result.errors)) process.stderr.write(`${reason?.message ?? reason}\n`);
  return EXIT.REJECTED;
}

/** The one name a patch file may carry: beside the state file it patches. */
const PATCH_FILE = '.state-patch.json';

/**
 * Whether this copy's host is told of the file route alone. Copilot CLI can refuse
 * a shell command that carries a long JSON document holding paths, so nothing
 * this copy prints offers one. Stdin is still read when a document comes on it.
 */
const FILE_ONLY = SHIPPED_HOST === 'copilot';

/** The label of the scratch directory a run's first patch is written in, and the name one made for it has. */
const FREEZE_LABEL = 'freeze';
const FREEZE_DIR = /^freeze-[A-Za-z0-9]+$/;

/**
 * Where `write-state` takes its patch file from, as `readInput`'s options.
 *
 * A run's first write has no run directory yet, and the freeze alone makes one,
 * so until the state file exists the patch may also sit in a directory
 * `scratch-dir --for=freeze` made: inside the project, ignored by git, and new
 * at every call, so two runs starting at once never share it. The rule stays
 * one fixed name in a place the verb can derive, so a patch is still read from,
 * and deleted from, nowhere else. Once the state file exists the run's own
 * place is the only one: a first patch named then belongs to another run that
 * picked the same directory, and landing it would patch this one.
 */
async function freezePatchPlace(flags) {
  const started = fs.existsSync(path.resolve(flags.state));
  const given = flags['patch-file'];
  if (given !== undefined) {
    const graph = await loadModule(VERBS.validate.module);
    const { SCRATCH_DIR } = await loadModule(VERBS['scratch-dir'].module);
    const scratch = path.join(path.resolve(entryOf(graph, 'projectRoot', VERBS.validate.module)()), '.maister', SCRATCH_DIR);
    const resolved = path.resolve(given);
    const dir = path.dirname(resolved);
    if (path.basename(resolved) === PATCH_FILE && path.dirname(dir) === scratch && FREEZE_DIR.test(path.basename(dir))) {
      if (started) {
        throw new UsageError(`the patch file ${resolved} is a first write's, and ${flags.state} already holds a run. `
          + `Nothing was written: to start a new run, take the next free directory name in --state; a later write of this run goes in ${path.join(path.dirname(path.resolve(flags.state)), PATCH_FILE)}`);
      }
      return {
        fileOf: () => anchoredFile({ given, expected: resolved, noun: 'the patch file', beside: 'in the directory scratch-dir made', Usage: UsageError }),
      };
    }
  }
  if (started) return {};
  return {
    fileOf: each => patchFileOf(each, { beside: `beside the state file it patches, or, for a run's first write, in the directory scratch-dir --for=${FREEZE_LABEL} prints` }),
    ...(FILE_ONLY ? { place: PATCH_FILE, how: ` in the directory scratch-dir --for=${FREEZE_LABEL} prints` } : {}),
  };
}

/**
 * A structured input: `{document, file}`, from the patch file when
 * `--patch-file` names one, else read whole from stdin. Unreadable or non-JSON
 * never ran.
 *
 * `what` names the document in the message because two verbs read one, and
 * "the patch is not JSON" reported for a gate request would send a caller to
 * the wrong document. An empty input is rejected; an empty *object* is not,
 * and for `write-state` that is a sanctioned call — the validate-and-republish
 * step of a resume. Both sources go through the same parse, so one document
 * lands the same bytes whichever way it arrived. Given a file, stdin is never
 * read. Without one, stdin is read to its end but never waited on for ever: a
 * terminal is refused unread, and a pipe silent for `STDIN_IDLE_MS` without
 * ending is refused (`lib/stdin.mjs` at the plugin root).
 *
 * `fileOf` anchors the file and `place` names it in the stdin message: the
 * run's patch file by default, another fixed place for a verb with no run.
 * `how` says where `place` is when its name alone does not. On a host told of
 * the file route alone (`FILE_ONLY`) every stdin message names only that route.
 */
async function readInput(flags, what, { fileOf = patchFileOf, place = null, how = '' } = {}) {
  if (flags['patch-file'] === undefined) {
    let read;
    try {
      read = await readStdin();
    } catch (err) {
      throw new UsageError(`${what} could not be read from stdin: ${err.message}`);
    }
    // The default is a pattern, its `<run>` for the reader to fill in, so it is shown as it stands.
    const pattern = `<run>/${PATCH_FILE}`;
    const routes = FILE_ONLY
      ? `Write it with your file tool to ${place ?? pattern}${how}, then name that file with --patch-file`
      : `Send it by here-string (<<< '<json>') or name it with --patch-file=${place === null ? pattern : shellPath(place)}`;
    if (read.refused === 'tty') throw new UsageError(`${what} was not given: stdin is a terminal. ${routes}`);
    if (read.refused === 'idle') {
      throw new UsageError(`${what} on stdin never ended (${read.bytes} bytes received, no end of input within`
        + ` ${STDIN_IDLE_MS} ms), so nothing was written. ${routes}`);
    }
    return { document: parseDocument(read.text, `${what} on stdin`, FILE_ONLY ? `. ${routes}` : ''), file: null };
  }
  const file = fileOf(flags);
  const text = readFileText(file, what, UsageError);
  return { document: parseDocument(text, `${what} in ${file}`), file };
}

/** The one name `project-profile --patch-file` may carry, in the project's `.maister/`. */
const PROFILE_FILE = '.project-profile.json';

/**
 * The profile file: `.project-profile.json` in the project's `.maister/`,
 * beside the `config.yml` the verb writes — there is no run to anchor a patch
 * file in. A regular file, not a link; the rules are `lib/input-file.mjs`'s.
 */
function profileFileOf(root) {
  return flags => anchoredFile({
    given: flags['patch-file'],
    expected: path.join(root, '.maister', PROFILE_FILE),
    noun: 'the profile file',
    beside: 'beside the config.yml it writes',
    Usage: UsageError,
  });
}

function parseDocument(text, where, hint = '') {
  if (text.trim() === '') throw new UsageError(`${where} is empty${hint}`);
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new UsageError(`${where} is not JSON: ${err.message}${hint}`);
  }
}

/**
 * The patch file, once it is known to be the one place a patch is read from:
 * `.state-patch.json` in the directory of `--state`, a regular file, not a link.
 * The run directory is the only place, a run's first write aside
 * (`freezePatchPlace`), so a patch can never be read from — or, on success,
 * deleted from — anywhere else. Why the name is fixed and what is
 * refused: `lib/input-file.mjs`.
 */
function patchFileOf(flags, { absentOk = false, beside = 'beside the state file it patches' } = {}) {
  return anchoredFile({
    given: flags['patch-file'],
    expected: path.join(path.dirname(path.resolve(flags.state)), PATCH_FILE),
    noun: 'the patch file',
    beside,
    Usage: UsageError,
    absentOk,
  });
}

/**
 * Delete the patch file once its document has landed, so a file left behind
 * always means "not applied". A refusal keeps it, for the caller to correct and
 * send again.
 */
function consume(input) {
  if (input.file) consumeFile(input.file);
}

/**
 * End the run, and under a dispatch driver only once its close-out is on disk.
 *
 * Reported unlike the other two state verbs, because what a caller needs from
 * it is not a list of files but one line to print: the marker is the **last**
 * line of stdout either way, and the refusal that explains it goes to stderr, so
 * a turn that ends on this verb ends on a line the C5 vocabulary matches. The
 * other stdout lines — one `missing-artifact:` line per declared artifact not
 * on disk, then one `missing-companion:` line per owed HTML companion not on
 * disk, then a stopped run's notice — go above the marker, never below it.
 * A warning goes to stderr, opening with `warning:`, and moves no exit code.
 * A top-level run's successful close under a terminal driver points at the
 * wrap-up on stderr, and the run's standard candidate lines follow that
 * pointer there, so stdout stays the marker. `--json` puts one line of facts
 * directly above it, for a driver, whatever the ending.
 */
async function runRunComplete(flags) {
  if (!flags.state) throw new UsageError('run-complete needs --state');
  const module = await loadModule(VERBS['run-complete'].module);
  const judge = entryOf(module, 'runComplete', VERBS['run-complete'].module);
  const result = judge({ state: flags.state, outbox: flags.outbox, dispatch_id: flags['dispatch-id'], attribution_asked_by: flags['attribution-asked-by'] });
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    // A failed run's `run-failed` is its ending, echoed as it is, so there is
    // no recovery to point at; every other `ok: false` is a refusal.
    if (!(result.errors || []).some(reason => reason.code === 'run-failed')) refuseRules('completeRefused');
  }
  for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning}\n`);
  for (const line of result.missing || []) process.stdout.write(`${line}\n`);
  if (result.notice) process.stdout.write(`${result.notice}\n`);
  if (flags.json === true) process.stdout.write(`${entryOf(module, 'endingFacts', VERBS['run-complete'].module)(result)}\n`);
  process.stdout.write(`${result.marker}\n`);
  if (result.wrap_up === 'run') {
    process.stderr.write(`${WRAP_UP}\n`);
    // What a second check leaves open, and the risks a person accepted.
    for (const line of result.risks ?? []) process.stderr.write(`${line}\n`);
    // A change approved while unfinished that no checkpoint spoke of again is said here.
    for (const line of result.earlier ?? []) process.stderr.write(`${line}\n`);
    // The run's standard candidate lines follow the pointer, in the block the wrap-up relays.
    const candidates = candidateLines(flags.state);
    for (const line of candidates.lines) process.stderr.write(`${line}\n`);
    for (const warning of candidates.warnings) process.stderr.write(`warning: ${warning}\n`);
  } else if (result.wrap_up === 'child') process.stderr.write('child run: no wrap-up — the parent\'s walk goes on\n');
  return result.ok ? EXIT.OK : EXIT.REJECTED;
}

/**
 * Print the prior phases' decisions and risks for pasting into a delegate
 * prompt.
 *
 * Unlike every other verb here it publishes nothing, so there is no list of
 * changed files to report: stdout *is* the result, and it is the bytes a caller
 * pastes. Exit 1 carries the refusal on stderr in the shape the two state verbs
 * use, so a caller that has learned one of them reads this one too.
 */
async function runPriorContext(flags) {
  if (!flags.state) throw new UsageError('prior-context needs --state');
  const module = await loadModule(VERBS['prior-context'].module);
  const render = entryOf(module, 'priorContext', VERBS['prior-context'].module);
  if (flags.node === '') throw new UsageError('prior-context --node needs a node id');
  const node = typeof flags.node === 'string' ? flags.node : null;
  const result = render({ state: flags.state, background: flags.background === true, node });
  return reportContext(result);
}

/**
 * Print the run-scoped context a delegate prompt carries. Reported like
 * `prior-context`: stdout is the bytes a caller pastes, a refusal is exit 1
 * with an empty stdout and the code first on stderr, and a warning goes to
 * stderr beside a block that still printed.
 */
async function runRunContext(flags) {
  if (!flags.state) throw new UsageError('run-context needs --state');
  if (!flags.node) throw new UsageError('run-context needs --node');
  const module = await loadModule(VERBS['run-context'].module);
  const render = entryOf(module, 'runContext', VERBS['run-context'].module);
  return reportContext(render({ state: flags.state, node: flags.node }));
}

/**
 * Print the brief a node reads before it runs. Reported like `run-context`;
 * the `rules:` pointer is passed in and printed by the module inside the
 * brief, so `reportContext` adds none of its own.
 */
async function runNodeBrief(flags) {
  if (!flags.state) throw new UsageError('node-brief needs --state');
  if (!flags.node) throw new UsageError('node-brief needs --node');
  const module = await loadModule(VERBS['node-brief'].module);
  const render = entryOf(module, 'nodeBrief', VERBS['node-brief'].module);
  return reportContext(render({ state: flags.state, node: flags.node, rules: rulesOf('nodeBrief'), readOnly: flags['read-only'] === true }));
}

/** `browser-scenarios` prints the list a delegate's prompt carries as it stands, like the context verbs. */
async function runBrowserScenarios(flags) {
  if (!flags.state) throw new UsageError('browser-scenarios needs --state');
  if (!flags.node) throw new UsageError('browser-scenarios needs --node, the browser checks\' node');
  const module = await loadModule(VERBS['browser-scenarios'].module);
  const list = entryOf(module, 'browserScenarios', VERBS['browser-scenarios'].module);
  return reportContext(list({ state: flags.state, node: flags.node }));
}

/** The shared report of the context verbs and `browser-scenarios`. */
function reportContext(result) {
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    return EXIT.REJECTED;
  }
  process.stdout.write(result.text);
  for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning}\n`);
  return EXIT.OK;
}

/**
 * Print the brief an operator reads at a gate.
 *
 * Reported like `prior-context` — stdout is the bytes a caller pastes into the
 * question, a refusal is exit 1 with an empty stdout and the code first on
 * stderr — except under `--json`, which reports like `resume-check`, the whole
 * result on stdout; and with one addition: a drifted definition is a warning, not a
 * refusal, so it goes to stderr beside a brief that still printed, or after
 * the refusal's code when one follows it.
 */
async function runGateBrief(flags) {
  if (!flags.state) throw new UsageError('gate-brief needs --state');
  if (!flags.node) throw new UsageError('gate-brief needs --node');
  const forms = GATE_BRIEF_FORMS.filter(form => flags[form] === true);
  if (forms.length > 1) {
    throw new UsageError(`gate-brief takes one form at most, not ${forms.map(form => `--${form}`).join(' and ')}: `
      + '--json is the in-session picker, --oneline the driven summary, --checkpoint the structured checkpoint, --request the driven gate request');
  }
  const form = forms[0] ?? 'plain';
  // Asking records the question and a set's file is used up, so neither is a look.
  if (flags['read-only'] === true && (form === 'ask' || flags['patch-file'] !== undefined)) {
    throw new UsageError(`gate-brief takes --read-only only with the forms that print, not with ${form === 'ask' ? '--ask' : '--patch-file'}: that one records the question or uses up the file`);
  }
  if ((flags.note !== undefined && form !== 'ask') || (flags.details === true && form !== 'ask' && form !== 'plain')) {
    throw new UsageError('gate-brief takes --note only with --ask, and --details alone or with --ask: they print the question tool\'s call for a revise\'s note, or the full brief, at a gate asked in session');
  }
  const detailsAlone = form === 'plain' && flags.details === true;
  if (flags.note !== undefined && flags.details === true) {
    throw new UsageError('gate-brief --ask takes --note or --details, not both: --note asks a chosen revise\'s note, --details writes out the full brief');
  }
  const explanation = explanationIn(flags, form);
  // Beside `--choices=explained` the patch file holds what is explained, never a question set.
  const setGiven = flags['patch-file'] !== undefined && explanation === null;
  // The profile shapes the in-session picker and nothing else: every other
  // form is read by a driver or a cockpit, which has no picker of this kind.
  // `--json` is the picker as data and `--ask` the call a tool of that profile
  // takes; a question set has one form, whatever the tool.
  if (flags.picker !== undefined && form !== 'json' && (form !== 'ask' || setGiven)) {
    throw new UsageError('gate-brief takes --picker only with --json or --ask, never beside --patch-file: it shapes the in-session picker');
  }
  // `--json` renders the profile with descriptions unless told otherwise; a
  // gate's `--ask` the labels-only call, as it always has.
  const picker = flags.picker ?? (form === 'ask' && !setGiven ? 'plain' : 'rich');
  if (!PICKERS.includes(picker)) {
    throw new UsageError(`gate-brief --picker takes ${PICKERS.join(' or ')}, not "${picker}"`);
  }
  // A re-ask is a driven request asked again, so it shapes that form alone.
  if (flags.reask !== undefined && form !== 'request') {
    throw new UsageError('gate-brief takes --reask only with --request: it opens a driven request asked again');
  }
  // A question set is carried to a driver, never to an in-session picker, so
  // it renders as the checkpoint or the request and nothing else. The file is
  // read and kept: the request printed here is what the caller writes over it.
  let questions;
  if (setGiven) {
    if (form !== 'checkpoint' && form !== 'request' && form !== 'ask') {
      throw new UsageError('gate-brief takes --patch-file only with --request, --checkpoint or --ask: a question set is carried to a driver, or to the question tool as its call, never rendered as a picker');
    }
    if (form === 'ask' && (flags.note !== undefined || flags.details === true)) {
      throw new UsageError('gate-brief --ask takes --patch-file or --note or --details: a question set has no revise and no full brief');
    }
    // A set asked again in a node's new attempt is asked as in its first:
    // nothing was missing from the earlier answer, so there is no revise to name.
    if (flags.reask !== undefined) {
      throw new UsageError('gate-brief takes --reask or --patch-file, not both: --reask asks a gate again for the note its revise lacked, and a question set asked again in a new attempt takes --patch-file alone');
    }
    questions = parseDocument(readFileText(patchFileOf(flags), 'the question set', UsageError), 'the question set in the patch file');
  }
  const module = await loadModule(VERBS['gate-brief'].module);
  const render = entryOf(module, 'gateBrief', VERBS['gate-brief'].module);
  if (form === 'ask') questions ??= entryOf(module, 'keepSetAt', VERBS['gate-brief'].module)(flags.state, flags.node);
  // A gate asked with --ask is the labels-only picker, rendered and cut down
  // to the one thing the session passes on; a question set renders its own.
  const asked = (form === 'ask' && questions === undefined) || detailsAlone;
  const result = render({ state: flags.state, node: flags.node, form: asked ? 'json' : form, picker: detailsAlone ? 'plain' : picker, reask: flags.reask, questions, choices: flags.choices, ...(form === 'request' ? { explanations: explanation } : { explanation }) });
  // A refusal's code comes first on stderr, and a drift warning is kept after
  // it: a drifted run that also lacks a summary must still say it drifted.
  if (!result.ok) for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  // Only the plain text is read by the asking session; the driven forms are
  // closed documents a driver or a panel reads, so they point at nothing.
  if (!result.ok && (form === 'plain' || form === 'ask')) refuseRules('gateBrief');
  for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning.message ?? warning}\n`);
  if (result.ok && result.panel && flags['read-only'] !== true) await publishPanel(flags.state, result.panel);
  const warnings = (result.warnings || []).map(warning => warning.message ?? warning);
  if (detailsAlone) {
    if (!result.ok) return EXIT.REJECTED;
    process.stdout.write(result.more_details.endsWith('\n') ? result.more_details : `${result.more_details}\n`);
    return EXIT.OK;
  }
  if (form === 'ask') {
    const code = picker === 'rich' && questions === undefined
      ? await printRichAsk(flags, result)
      : SHIPPED_HOST === 'codex'
        ? await printCodexAsk(flags, result)
        : SHIPPED_HOST === 'agy'
          ? await printAgyAsk(flags, result)
          : SHIPPED_HOST === 'opencode'
            ? await printOpencodeAsk(flags, result)
            : await printAsk(flags, result, entryOf(module, 'noteForm', VERBS['gate-brief'].module));
    // The set, or an explanation, has become the call: a file left behind would read as a patch
    // not yet applied. A refusal keeps it, for the caller to correct.
    if (code === EXIT.OK && flags['patch-file'] !== undefined) consumeFile(patchFileOf(flags));
    return code;
  }
  if (form === 'json') {
    // The picker as data, so nothing is parsed out of prose: a refusal is the
    // same JSON with `ok: false`, beside the stderr lines above.
    report(result.ok
      ? { ok: true, ...result.picker, more_details: result.more_details, errors: [], warnings, rules: rulesOf('gateBrief') }
      : { ok: false, errors: result.errors, warnings, rules: rulesOf('gateBrief') });
    if (result.ok && explanation !== null) consumeFile(patchFileOf(flags));
    return result.ok ? EXIT.OK : EXIT.REJECTED;
  }
  if (!result.ok) return EXIT.REJECTED;
  // The checkpoint and the request are documents, printed whole and nothing
  // else, so a caller can write stdout to a file as it stands.
  if (form === 'checkpoint') process.stdout.write(`${JSON.stringify(result.checkpoint, null, 2)}\n`);
  else if (form === 'request') {
    process.stdout.write(`${JSON.stringify(result.request, null, 2)}\n`);
    if (explanation !== null) consumeFile(patchFileOf(flags));
  }
  else if (form === 'oneline') process.stdout.write(result.text);
  else {
    process.stdout.write(result.text.endsWith('\n') ? result.text : `${result.text}\n`);
    // A brief that closes the run asks nothing, so it carries no asking rules.
    if (!result.closes) printRules('gateBrief');
  }
  return EXIT.OK;
}

/** The forms `gate-brief` renders besides its plain text, one at a time. */
const GATE_BRIEF_FORMS = ['oneline', 'json', 'checkpoint', 'request', 'ask'];

/**
 * What `--choices` asks for, checked: null, or what the patch file holds under
 * `explained` — the words for the question asked in session, or for a driven
 * request (`form` `request`) a map from a choice's name to its words. The flag
 * shapes how a gate is asked, so it goes with the forms that ask one, and the
 * words go with the two that have a place for them.
 */
function explanationIn(flags, form, verb = 'gate-brief') {
  if (flags.choices === undefined) return null;
  if (!CHOICE_WAYS.includes(flags.choices)) throw new UsageError(`${verb} --choices takes ${CHOICE_WAYS.slice(0, -1).join(', ')} or ${CHOICE_WAYS.at(-1)}, not "${flags.choices}"`);
  if (!['ask', 'json', 'checkpoint', 'request'].includes(form) || flags.note !== undefined) {
    throw new UsageError('gate-brief takes --choices only with --ask, --json, --checkpoint or --request, and never beside --note: it says how a product choice still open at the gate is asked');
  }
  if (flags.choices !== 'explained') {
    if (flags['patch-file'] !== undefined) throw new UsageError(`${verb} --choices=${flags.choices} takes no --patch-file: only --choices=explained reads one, what to explain`);
    return null;
  }
  if (form === 'checkpoint' || flags.details === true) throw new UsageError('gate-brief takes --choices=explained only with --ask, --json or --request, never beside --details: the words go into the question asked in session or into a driven request');
  const driven = form === 'request';
  const [key, shape, what] = driven
    ? ['explanations', '{"explanations": {"<a choice\'s name>": "<what each way changes and for whom>"}}', 'one text for each choice named']
    : ['explanation', '{"explanation": "<what each way changes and for whom>"}', 'the words to show'];
  if (flags['patch-file'] === undefined) throw new UsageError(`${verb} --choices=explained needs --patch-file: the file holds ${shape}`);
  const held = parseDocument(readFileText(patchFileOf(flags), 'the explanation', UsageError), 'the explanation in the patch file');
  const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const given = isMap(held) && Object.keys(held).length === 1 ? held[key] : undefined;
  const texts = !driven ? [given] : isMap(given) ? Object.values(given) : [];
  if (texts.length === 0 || !texts.every(text => typeof text === 'string' && text.trim() !== '')) {
    throw new UsageError(`${verb} --choices=explained reads a patch file holding "${key}" alone, ${what}: ${shape}`);
  }
  return given;
}

/** The option `id` of the question a gate is asked with, one it only names included, or undefined. */
function offeredOption(result, id) {
  return offeredOptions(result).find(each => each.id === id);
}

function offeredOptions({ picker }) {
  return [...picker.options, ...(picker.choice?.named ?? [])];
}

/**
 * `gate-brief --ask`: the question tool's call arguments as JSON — the gate's
 * form, the form of a chosen revise's note question under `--note`, or a
 * question set's form under `--patch-file` — and nothing else on stdout but
 * the `question:` line Copilot's build prints above it (`printedAsk`), with
 * what each answer means below that line only when the ids the tool returns do
 * not say it (`needsAnswerLines`), so the JSON is the whole call. Every time a session was handed the call
 * beside the parts it is built from, it rebuilt the call from the parts and
 * dropped the labels, the recommendation and More details on the way. Under
 * `--details` the full brief, as text, which the session writes out when More
 * details is chosen.
 */
async function printAsk(flags, result, noteForm) {
  if (!result.ok) return EXIT.REJECTED;
  if (result.ask) return printCall(flags, result.ask);
  if (flags.details === true) {
    process.stdout.write(result.more_details.endsWith('\n') ? result.more_details : `${result.more_details}\n`);
    return EXIT.OK;
  }
  if (flags.note !== undefined) {
    const option = offeredOption(result, flags.note);
    if (!option?.note_question) return refuseNote(flags, result);
    return printCall(flags, noteForm(option.note_question));
  }
  const shapes = await loadModule('checkpoint.mjs');
  const lines = entryOf(shapes, 'needsAnswerLines', 'checkpoint.mjs')(result.picker)
    ? entryOf(shapes, 'answerLines', 'checkpoint.mjs')(result.picker, { gate: flags.node, noteCall: id => `gate-brief ${gateTarget(flags.state, flags.node)} --ask --note=${id}` })
    : [];
  return printCall(flags, result.picker.form, { lines });
}

/**
 * `gate-brief --ask --details` under the `rich` profile: the gate asked again
 * with the full brief as its question (`detailsPicker`), its options the
 * gate's own without More details, printed as `--ask` prints the gate — the
 * `question:` line, what each answer means, then the call. The session asks
 * it in place of the gate's question and writes nothing of its own: text
 * written before a question is not always drawn before it. When the brief
 * does not fit, the question names the file that holds the whole brief,
 * written here, and what it left out, and a `left out:` line (`REST_NOTE`)
 * above the call says that line is passed on too; nothing else is written.
 */
function printRichDetails(flags, result, shapes, target) {
  if (result.picker.options.length === 0) {
    process.stdout.write(result.more_details.endsWith('\n') ? result.more_details : `${result.more_details}\n`);
    return EXIT.OK;
  }
  const brief = entryOf(shapes, 'detailsBriefPath', 'checkpoint.mjs')(flags.state, flags.node);
  const asked = entryOf(shapes, 'detailsPicker', 'checkpoint.mjs')(result.checkpoint, result.picker, brief.shown);
  if (asked.dropped.length) {
    fs.mkdirSync(path.dirname(brief.file), { recursive: true });
    fs.writeFileSync(brief.file, result.more_details.endsWith('\n') ? result.more_details : `${result.more_details}\n`);
  }
  const picker = { ...result.picker, question: asked.question, options: asked.options };
  const noteCall = id => `gate-brief ${target} --ask --picker=rich --note=${id}`;
  const lines = [QUESTION_LINE.claude, ...(asked.dropped.length ? [REST_NOTE] : []), ...entryOf(shapes, 'answerLines', 'checkpoint.mjs')(picker, { gate: flags.node, noteCall, detailsAsk: true })];
  return printLined(lines, entryOf(shapes, 'callOf', 'checkpoint.mjs')(picker));
}

/**
 * `gate-brief --ask` under the `rich` profile: the call of a question tool
 * that shows a description under each option. Above the call, the `question:`
 * line and what each answer means (`answerLines`); the call is those
 * arguments and nothing else. Under `--note`, a chosen revise's note question
 * (`noteCallOf`): the call with the note each option sends, or — with fewer
 * than two suggestions, which the tool cannot list — the question as words to
 * send; either way a `send it:` line gives the `gate-revise` call the note
 * goes in. A gate with no option left prints its question as words too
 * (`NO_OPTIONS_LINE`). No record is kept: the record is for a host hook that
 * hands the call over, and the host of this profile has none.
 */
async function printRichAsk(flags, result) {
  if (!result.ok) return EXIT.REJECTED;
  const shapes = await loadModule('checkpoint.mjs');
  const target = gateTarget(flags.state, flags.node);
  if (flags.details === true) return printRichDetails(flags, result, shapes, target);
  if (flags.note === undefined) {
    // A gate the changed workflow no longer holds has no option to list: its question as words.
    if (result.picker.options.length === 0) {
      process.stdout.write(`${NO_OPTIONS_LINE}\n\n${result.picker.question}\n`);
      return EXIT.OK;
    }
    const noteCall = id => `gate-brief ${target} --ask --picker=rich --note=${id}`;
    const lines = [QUESTION_LINE.claude, ...entryOf(shapes, 'answerLines', 'checkpoint.mjs')(result.picker, { gate: flags.node, noteCall, detailsAsk: true })];
    return printLined(lines, entryOf(shapes, 'callOf', 'checkpoint.mjs')(result.picker));
  }
  const option = offeredOption(result, flags.note);
  if (!option?.note_question) return refuseNote(flags, result);
  const note = entryOf(shapes, 'noteCallOf', 'checkpoint.mjs')(option, `gate-revise ${target} --option=${option.id}`);
  if (note.call) return printLined([NOTE_LINE.call, ...note.lines], note.call);
  const yes = note.yes === null ? '' : `; a reply of "yes" sends: ${note.yes}`;
  process.stdout.write(`${NOTE_LINE.text}${yes}\n${note.send}\n\n${note.text}\n`);
  return EXIT.OK;
}

/**
 * `gate-brief --ask` on a Codex build: the call of Codex's question tool,
 * `request_user_input`, below the `question:` line (`printCall`), its label map
 * written beside the record. A gate's call has the lines that say what each
 * answer means above it (`codexAnswerLines`), since the tool returns labels;
 * a revise's note (`--note`) has its notes and the `send it:` line above it,
 * or with fewer than two suggestions is the question as words to send, as on
 * Claude Code, with no call and so no record. A question set's call has the
 * line for a free-text question the node names beside it after the call.
 * A gate with no option left prints its question as words.
 */
async function printCodexAsk(flags, result) {
  if (!result.ok) return EXIT.REJECTED;
  if (result.ask) return printCall(flags, result.ask, { labels: result.labels, after: [TYPED_LINE.property] });
  if (flags.details === true) {
    process.stdout.write(result.more_details.endsWith('\n') ? result.more_details : `${result.more_details}\n`);
    return EXIT.OK;
  }
  const shapes = await loadModule('checkpoint.mjs');
  const target = gateTarget(flags.state, flags.node);
  if (flags.note === undefined) {
    if (result.picker.options.length === 0) {
      process.stdout.write(`${NO_OPTIONS_LINE}\n\n${result.picker.question}\n`);
      return EXIT.OK;
    }
    const noteCall = id => `gate-brief ${target} --ask --note=${id}`;
    const lines = entryOf(shapes, 'codexAnswerLines', 'checkpoint.mjs')(result.picker, { gate: flags.node, noteCall, details: `gate-brief ${target} --details` });
    return printCall(flags, result.picker.form, { labels: result.picker.labels, lines });
  }
  const option = offeredOption(result, flags.note);
  if (!option?.note_question) return refuseNote(flags, result);
  const note = entryOf(shapes, 'codexNoteCallOf', 'checkpoint.mjs')(option, `gate-revise ${target} --option=${option.id}`);
  if (note.call) return printCall(flags, note.call, { labels: note.labels, lines: note.lines });
  const yes = note.yes === null ? '' : `; a reply of "yes" sends: ${note.yes}`;
  process.stdout.write(`${NOTE_LINE.text}${yes}\n${note.send}\n\n${note.text}\n`);
  return EXIT.OK;
}

/**
 * `gate-brief --ask` on an Antigravity CLI build: the call of its question
 * tool, `ask_question`, below the `question:` line (`printCall`), its
 * position-keyed label map written beside the record. A gate's call has the
 * lines that say what each answer means above it (`agyAnswerLines`), since the
 * tool returns labels; a revise's note (`--note`) has its notes and the
 * `send it:` line above it, or with fewer than two suggestions is the question
 * as words to send, with no call and so no record. A question set's call has
 * the line for a free-text question the node names beside it after the call.
 * A gate with no option left prints its question as words.
 */
async function printAgyAsk(flags, result) {
  if (!result.ok) return EXIT.REJECTED;
  if (result.ask) return printCall(flags, result.ask, { labels: result.labels, after: [TYPED_LINE.property] });
  if (flags.details === true) {
    process.stdout.write(result.more_details.endsWith('\n') ? result.more_details : `${result.more_details}\n`);
    return EXIT.OK;
  }
  const shapes = await loadModule('checkpoint.mjs');
  const target = gateTarget(flags.state, flags.node);
  if (flags.note === undefined) {
    if (result.picker.options.length === 0) {
      process.stdout.write(`${NO_OPTIONS_LINE}\n\n${result.picker.question}\n`);
      return EXIT.OK;
    }
    const noteCall = id => `gate-brief ${target} --ask --note=${id}`;
    const lines = entryOf(shapes, 'agyAnswerLines', 'checkpoint.mjs')(result.picker, { gate: flags.node, noteCall, details: `gate-brief ${target} --details` });
    return printCall(flags, result.picker.form, { labels: result.picker.labels, lines });
  }
  const option = offeredOption(result, flags.note);
  if (!option?.note_question) return refuseNote(flags, result);
  const note = entryOf(shapes, 'agyNoteCallOf', 'checkpoint.mjs')(option, `gate-revise ${target} --option=${option.id}`);
  if (note.call) return printCall(flags, note.call, { labels: note.labels, lines: note.lines });
  const yes = note.yes === null ? '' : `; a reply of "yes" sends: ${note.yes}`;
  process.stdout.write(`${NOTE_LINE.text}${yes}\n${note.send}\n\n${note.text}\n`);
  return EXIT.OK;
}

/**
 * `gate-brief --ask` on an opencode build: the call of opencode's question
 * tool below the `question:` line (`printCall`), its label map written beside
 * the record, as on Codex. A gate's call has the lines that say what each
 * answer means above it (`opencodeAnswerLines`), since the tool returns
 * labels; a revise's note (`--note`) has its notes and the `send it:` line
 * above it, or with fewer than two suggestions is the question as words to
 * send, with no call and so no record. A question set's call has the line for
 * a free-text question the node names beside it after the call. A gate with
 * no option left prints its question as words.
 */
async function printOpencodeAsk(flags, result) {
  if (!result.ok) return EXIT.REJECTED;
  if (result.ask) return printCall(flags, result.ask, { labels: result.labels, after: [TYPED_LINE.property] });
  if (flags.details === true) {
    process.stdout.write(result.more_details.endsWith('\n') ? result.more_details : `${result.more_details}\n`);
    return EXIT.OK;
  }
  const shapes = await loadModule('checkpoint.mjs');
  const target = gateTarget(flags.state, flags.node);
  if (flags.note === undefined) {
    if (result.picker.options.length === 0) {
      process.stdout.write(`${NO_OPTIONS_LINE}\n\n${result.picker.question}\n`);
      return EXIT.OK;
    }
    const noteCall = id => `gate-brief ${target} --ask --note=${id}`;
    const lines = entryOf(shapes, 'opencodeAnswerLines', 'checkpoint.mjs')(result.picker, { gate: flags.node, noteCall, details: `gate-brief ${target} --details` });
    return printCall(flags, result.picker.form, { labels: result.picker.labels, lines });
  }
  const option = offeredOption(result, flags.note);
  if (!option?.note_question) return refuseNote(flags, result);
  const note = entryOf(shapes, 'opencodeNoteCallOf', 'checkpoint.mjs')(option, `gate-revise ${target} --option=${option.id}`);
  if (note.call) return printCall(flags, note.call, { labels: note.labels, lines: note.lines });
  const yes = note.yes === null ? '' : `; a reply of "yes" sends: ${note.yes}`;
  process.stdout.write(`${NOTE_LINE.text}${yes}\n${note.send}\n\n${note.text}\n`);
  return EXIT.OK;
}

/** The lines, a blank line and the call, as a gate's brief prints them. */
function printLined(lines, call) {
  process.stdout.write(`${lines.join('\n')}\n\n${askText(call)}`);
  return EXIT.OK;
}

/** `--note` naming an option that is no revise of this gate: the refusal, with the revises it does offer. */
function refuseNote(flags, result) {
  const revises = offeredOptions(result).filter(each => each.note_question).map(each => each.id);
  process.stderr.write(`gate-brief-note-not-revise: --note=${flags.note} is not a revise option this gate offers (${revises.length ? revises.join(', ') : 'it offers none'}); correct the --note argument to the revise the operator chose — no state write fixes this\n`);
  refuseRules('gateBrief');
  return EXIT.REJECTED;
}

/**
 * The question tool's call, as `--ask` prints it, and its record beside the
 * run's state (`lib/ask-record.mjs` writes it and retires the previous note).
 * On Copilot the call is printed below the `question:` line a gate's brief
 * carries: a session handed the JSON alone left `type` and `required` out of
 * its first call. On Codex, the Antigravity CLI and opencode the label map
 * `labels` is written before the record, and `lines` go between the `question:` line and the
 * call. `after` follows the call, apart by a blank line, on every host but Claude Code. The record holds the call alone.
 */
function printCall(flags, call, { labels = null, lines = [], after = [] } = {}) {
  const text = recordAsk({ runDir: path.dirname(path.resolve(flags.state)), call, labels });
  // Copilot's call carries ids, so it has lines only for a question whose ids are no checkpoint answer.
  process.stdout.write(SHIPPED_HOST === 'copilot' && lines.length ? `${[QUESTION_LINE.copilot, ...lines].join('\n')}\n\n${text}` : printedAsk(text, SHIPPED_HOST, lines));
  if (SHIPPED_HOST !== 'claude' && after.length) process.stdout.write(`\n${after.join('\n')}\n`);
  return EXIT.OK;
}

/**
 * Print one decision area for the convergence node asking it.
 *
 * Reported like `gate-brief`: under `--json` the whole result on stdout, a
 * refusal included; otherwise stdout is what a caller pastes and a refusal is
 * exit 1 with an empty stdout and the code first on stderr. A file the verb
 * cannot use is a `warning:` line on stderr and exit 0 with nothing to paste —
 * `{ok: true, fallback: true}` under `--json` — so the node composes the area
 * itself. Writes no state and no panel.
 */
async function runAreaBrief(flags) {
  if (!flags.state) throw new UsageError('area-brief needs --state');
  if (!flags.node) throw new UsageError('area-brief needs --node');
  const areas = flags.area || [];
  const set = flags['patch-file'] !== undefined;
  if (flags.check === true) {
    const others = ['area', 'json', 'picker', 'patch-file', 'ask', 'details'].filter(flag => flags[flag] !== undefined);
    if (others.length) {
      throw new UsageError(`area-brief takes --check alone, without --${others.join(', --')}: it reports whether the areas file is usable, and renders no area`);
    }
    const module = await loadModule(VERBS['area-brief'].module);
    const result = entryOf(module, 'areaBrief', VERBS['area-brief'].module)({ state: flags.state, node: flags.node, form: 'check' });
    if (!result.ok) for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning}\n`);
    report(result.ok
      ? { ...result, rules: rulesOf('areaBrief') }
      : { ok: false, errors: result.errors, warnings: result.warnings || [], rules: rulesOf('areaBrief') });
    return result.ok ? EXIT.OK : EXIT.REJECTED;
  }
  if (set && flags.json === true) {
    throw new UsageError('area-brief takes --json or --patch-file, not both: --json is the in-session picker, --patch-file the driven question set');
  }
  if (flags.ask === true && (set || flags.json === true)) {
    throw new UsageError('area-brief takes --ask alone, without --json or --patch-file: --ask prints the question tool\'s call for one area');
  }
  if (flags.details === true && flags.ask !== true && !(flags.json === true && flags.picker === 'rich')) {
    throw new UsageError('area-brief takes --details only with --ask, or with --json --picker=rich: it writes out the area\'s full write-up, or asks the area again with it as the question, when More details is chosen');
  }
  // `--ask` is the labels-only picker cut down to the call the session passes on.
  const asked = flags.ask === true;
  const form = set ? 'set' : flags.json === true || asked ? 'picker' : 'write-up';
  if (flags.picker !== undefined && form !== 'picker') {
    throw new UsageError('area-brief takes --picker only with --json: it shapes the in-session picker');
  }
  const picker = flags.picker ?? 'rich';
  if (!PICKERS.includes(picker)) {
    throw new UsageError(`area-brief --picker takes ${PICKERS.join(' or ')}, not "${picker}"`);
  }
  if (form !== 'set' && areas.length !== 1) {
    throw new UsageError(`area-brief ${asked ? '--ask' : form === 'picker' ? '--json' : 'without --json or --patch-file'} takes exactly one --area, not ${areas.length}: `
      + 'one area is asked, or shown in full, at a time');
  }
  // The set is the verb's own write, so nothing need be there yet; what is
  // there must still be the one patch file, never a link or a directory.
  const patchFile = set ? patchFileOf(flags, { absentOk: true }) : null;
  const module = await loadModule(VERBS['area-brief'].module);
  const render = entryOf(module, 'areaBrief', VERBS['area-brief'].module);
  const result = render({ state: flags.state, node: flags.node, areas, form, picker: asked ? 'plain' : picker, patchFile, details: !asked && flags.details === true, asked });
  if (!result.ok) for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  if (!result.ok && (form !== 'picker' || asked)) refuseRules('areaBrief');
  for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning}\n`);
  if (asked) {
    // The whole output is the call, or the write-up under --details; a
    // fallback prints nothing, as the text forms' does, and the node composes
    // the area itself.
    if (!result.ok) return EXIT.REJECTED;
    if (result.fallback) return EXIT.OK;
    if (flags.details === true) process.stdout.write(result.more_details.endsWith('\n') ? result.more_details : `${result.more_details}\n`);
    else if (SHIPPED_HOST === 'codex') {
      // Codex's tool takes no text: what to check is asked as words after the call.
      const { call, labels, check } = entryOf(module, 'codexAreaForm', VERBS['area-brief'].module)(result);
      return printCall(flags, call, { labels, after: check === null ? [] : [TYPED_LINE.check, check] });
    } else if (SHIPPED_HOST === 'agy') {
      // What to check is asked as words after the call, as on Codex.
      const { call, labels, check } = entryOf(module, 'agyAreaForm', VERBS['area-brief'].module)(result);
      return printCall(flags, call, { labels, after: check === null ? [] : [TYPED_LINE.check, check] });
    } else if (SHIPPED_HOST === 'opencode') {
      // opencode's tool takes what to check as words after the call, as Codex's does.
      const { call, labels, check } = entryOf(module, 'opencodeAreaForm', VERBS['area-brief'].module)(result);
      return printCall(flags, call, { labels, after: check === null ? [] : [TYPED_LINE.check, check] });
    } else {
      // Copilot's form carries the choice alone: what to check follows it as words, as on the other hosts.
      const check = entryOf(module, 'checkOf', VERBS['area-brief'].module)(result);
      return printCall(flags, entryOf(module, 'formOf', VERBS['area-brief'].module)(result), { after: check === null ? [] : [TYPED_LINE.check, check] });
    }
    return EXIT.OK;
  }
  if (form === 'picker') {
    // A re-ask that could not hold the whole write-up names the file it is
    // written to here, its one write.
    if (result.ok && result.brief_file) {
      fs.mkdirSync(path.dirname(result.brief_file), { recursive: true });
      fs.writeFileSync(result.brief_file, result.more_details.endsWith('\n') ? result.more_details : `${result.more_details}\n`);
      delete result.brief_file;
    }
    // The key rides on a fallback too: the node then composes the area
    // itself, and the section says how.
    report(result.ok
      ? { ...result, rules: rulesOf('areaBrief') }
      : { ok: false, errors: result.errors, warnings: result.warnings || [], rules: rulesOf('areaBrief') });
    return result.ok ? EXIT.OK : EXIT.REJECTED;
  }
  if (!result.ok) return EXIT.REJECTED;
  // A text-form fallback has nothing to paste, so nothing to point from.
  if (result.fallback) return EXIT.OK;
  if (form === 'set') process.stdout.write(`${result.file}\n`);
  else process.stdout.write(`${result.text}\n`);
  printRules('areaBrief');
  return EXIT.OK;
}

/**
 * Print a reviewer's findings as the reviewing node's question set.
 *
 * Reported like `area-brief`'s set form: a refusal is exit 1 with an empty
 * stdout and the code first on stderr; a findings list the verb cannot use is
 * a `warning:` line on stderr and exit 0 with nothing to paste. Otherwise the
 * set is printed as JSON, or, with `--patch-file`, written there and the
 * file's path printed. Writes no state and no panel.
 */
async function runFindingBrief(flags) {
  if (!flags.state) throw new UsageError('finding-brief needs --state');
  if (!flags.node) throw new UsageError('finding-brief needs --node');
  if (typeof flags['findings-file'] !== 'string' || flags['findings-file'] === '') {
    throw new UsageError('finding-brief needs --findings-file: the reviewer\'s findings list, inside the run directory, spelled from the run directory or the project root');
  }
  // The set is the verb's own write, so nothing need be there yet.
  const patchFile = flags['patch-file'] !== undefined ? patchFileOf(flags, { absentOk: true }) : null;
  const module = await loadModule(VERBS['finding-brief'].module);
  const render = entryOf(module, 'findingBrief', VERBS['finding-brief'].module);
  const result = render({ state: flags.state, node: flags.node, findingsFile: flags['findings-file'], patchFile });
  if (!result.ok) for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  if (!result.ok) refuseRules('findingBrief');
  for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning}\n`);
  if (!result.ok) return EXIT.REJECTED;
  if (result.fallback) return EXIT.OK;
  // The bare set is JSON on stdout and carries no pointer, so stdout parses
  // as it stands. The patch-file form prints the file's path and then the
  // pointer, never writing it into the file: the file holds the set alone.
  if (patchFile === null) {
    process.stdout.write(`${JSON.stringify(result.set, null, 2)}\n`);
    return EXIT.OK;
  }
  process.stdout.write(`${result.file}\n`);
  printRules('findingBrief');
  return EXIT.OK;
}

/**
 * Write the brief's panel to the run's `display/next.json`, for an editor
 * extension to draw above the question. Display only: whatever goes wrong is
 * one stderr line and the brief stands as printed. It stays out of the
 * `--json` warnings, which carry what the asking model must relay — a panel
 * is nothing it relays.
 */
async function publishPanel(state, panel) {
  const warn = (file, detail) => process.stderr.write(`warning: ${file} was not written (${detail}); the brief is unaffected\n`);
  try {
    const module = await loadModule('display-files.mjs');
    const publish = entryOf(module, 'publishNext', 'display-files.mjs');
    for (const warning of publish({ runDir: path.dirname(path.resolve(state)), panel })) {
      warn(warning.file, `${warning.code}: ${warning.message}`);
    }
  } catch (err) {
    warn('display/next.json', err.message);
  }
  // The dashboard's data names the checkpoint that waits, read from the panel
  // just published; display only, so a failure is one line like the panel's.
  try {
    const module = await loadModule('state.mjs');
    const reproject = entryOf(module, 'reprojectWaiting', 'state.mjs');
    for (const warning of reproject({ state })) warn('dashboard-data.js', `${warning.code}: ${warning.message}`);
  } catch (err) {
    warn('dashboard-data.js', err.message);
  }
}

/**
 * Draw the plan's page again from the markdown plan.
 *
 * Reported like `validate` — the whole JSON result on stdout — because what a
 * caller needs back is data, not a list of files: whether anything was
 * written and which groups the plan marks done. A no-op (HTML output off for
 * the run, or no run around the plan and no page beside it) is a success that
 * names its reason.
 */
async function runSyncPlan(flags) {
  if (!flags.plan) throw new UsageError('sync-plan needs --plan');
  const module = await loadModule(VERBS['sync-plan'].module);
  const sync = entryOf(module, 'syncPlan', VERBS['sync-plan'].module);
  const result = sync({ plan: flags.plan, state: flags.state ?? null });
  report(result);
  if (result.ok) return EXIT.OK;
  for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  return EXIT.REJECTED;
}

/**
 * `draw-pages` prints its lines on stdout, one per page and each page's shape
 * departures after it, and each page it could not write as a `warning:` line
 * on stderr; a refusal's code first on stderr at exit 1. Neither flag is a
 * usage error: there is nothing to draw.
 */
async function runDrawPages(flags) {
  if (flags.state === undefined && flags.file === undefined) throw new UsageError('draw-pages needs --state, --file, or both');
  const module = await loadModule(VERBS['draw-pages'].module);
  const draw = entryOf(module, 'drawPages', VERBS['draw-pages'].module);
  const result = draw({ state: flags.state ?? null, file: flags.file ?? null });
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    return EXIT.REJECTED;
  }
  for (const line of result.lines) process.stdout.write(`${line}\n`);
  for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning}\n`);
  return EXIT.OK;
}

/** The entry file's one name, beside the plan: `group-done --entry-file` reads it from nowhere else. */
const ENTRY_FILE = '.work-log-entry.md';

/**
 * `wave-start` and `group-done` report like `sync-plan`: the result as JSON on
 * stdout, each warning as a `warning:` line on stderr, a refusal's message on
 * stderr with its code first and exit 1. `group-done` deletes its entry file
 * once the entry is in the log, and keeps it on a refusal.
 */
async function runWaveStart(flags) {
  if (!flags.plan) throw new UsageError('wave-start needs --plan');
  if (!/^[1-9]\d*$/.test(flags.wave ?? '')) throw new UsageError('wave-start needs --wave, the wave\'s number');
  const module = await loadModule(VERBS['wave-start'].module);
  const start = entryOf(module, 'waveStart', VERBS['wave-start'].module);
  return reportProgress(start({ plan: flags.plan, state: flags.state ?? null, wave: Number(flags.wave), groups: groupsOf(flags, 'wave-start') }));
}

async function runGroupDone(flags) {
  if (!flags.plan) throw new UsageError('group-done needs --plan');
  const groups = groupsOf(flags, 'group-done');
  if (!flags['entry-file']) throw new UsageError(`group-done needs --entry-file, naming the entry written to ${ENTRY_FILE} beside the plan`);
  const file = anchoredFile({
    given: flags['entry-file'],
    expected: flags.state
      ? path.join(path.dirname(path.resolve(flags.state)), 'implementation', ENTRY_FILE)
      : path.join(path.dirname(path.resolve(flags.plan)), ENTRY_FILE),
    noun: 'the entry file',
    beside: flags.state ? 'in the run\'s implementation folder' : 'beside the plan it records',
    Usage: UsageError,
  });
  const entry = readFileText(file, 'the work-log entry', UsageError);
  const module = await loadModule(VERBS['group-done'].module);
  const done = entryOf(module, 'groupDone', VERBS['group-done'].module);
  const code = reportProgress(done({ plan: flags.plan, state: flags.state ?? null, groups, entry }));
  if (code === EXIT.OK) consumeFile(file);
  return code;
}

/** `--groups=3` or `--groups=2b.1,M.1`: group ids as the plan's headings write them. */
function groupsOf(flags, verb) {
  const groups = parseGroupList(flags.groups);
  if (groups === null) throw new UsageError(`${verb} needs --groups, the group ids separated by commas, ${GROUP_ID_RULE}`);
  return groups;
}

function reportProgress(result) {
  const { warnings = [], ...rest } = result;
  report(rest);
  for (const warning of warnings) process.stderr.write(`warning: ${warning}\n`);
  if (result.ok) return EXIT.OK;
  for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  return EXIT.REJECTED;
}

/**
 * Say whether a task directory is a run this engine resumes.
 *
 * Reported like `locate` — the whole JSON result on stdout, exit 1 for a
 * directory it does not resume — so the refusal's `message`, which is written
 * for the operator, is read from the same place as the frozen workflow's name.
 * A warning goes to stderr, opening with `warning:`, and stays out of the JSON.
 * A run it accepts that has not ended has its pages drawn again, and the JSON
 * carries `redrawn` when that wrote a file; a run that has ended is not written.
 *
 * With no `--state` it finds the runs waiting on a gate under the working
 * directory, the project root: exit 0 however many, and nothing is opened or
 * written. The same verb, because a host classifies a read-only call by its name.
 */
async function runResumeCheck(flags) {
  if (await nodeTooOld()) return EXIT.REJECTED;
  const module = await loadModule(VERBS['resume-check'].module);
  if (!flags.state) {
    report(entryOf(module, 'findWaiting', VERBS['resume-check'].module)({ root: process.cwd() }));
    return EXIT.OK;
  }
  const check = entryOf(module, 'resumeCheck', VERBS['resume-check'].module);
  const { warnings = [], ...result } = check({ state: flags.state });
  report(result);
  if (result.ok && result.gate) await printResumeSection(module);
  for (const warning of warnings) process.stderr.write(`warning: ${warning}\n`);
  if (result.ok) await openAfter(flags);
  return result.ok ? EXIT.OK : EXIT.REJECTED;
}

/**
 * The section a resume of a waiting gate reads, printed after the JSON and a blank
 * line with the reference print's own heading. A session that was already printed
 * it whole gets one line in its place, which names the print and the call that
 * repeats it; the print is recorded for the session under its own folder, the
 * one this call runs from and its compaction hook clears, whatever checkout the
 * run is in, and a record that cannot be written is a `warning:` line on stderr.
 * A section that cannot be printed leaves the JSON as it is, one `warning:` line
 * on stderr naming the call that prints it, and the exit code unchanged.
 */
async function printResumeSection(module) {
  const at = 'references/gates.md § Driver-suspended mode — resume';
  const file = VERBS['resume-check'].module;
  if (entryOf(module, 'resumeSectionShown', file)()) {
    process.stdout.write(`\n${entryOf(module, 'resumeSectionPointer', file)()}\n`);
    return;
  }
  try {
    const print = entryOf(await loadModule(VERBS.reference.module), 'reference', VERBS.reference.module);
    const printed = print({ ats: [at], pluginRoot: PLUGIN_ROOT });
    if (printed.ok) {
      process.stdout.write(`\n${printed.text}`);
      for (const warning of entryOf(module, 'markResumeSectionShown', file)()) process.stderr.write(`warning: ${warning}\n`);
      return;
    }
    const first = (printed.errors || [])[0];
    const code = first?.code ?? 'reference-unreadable';
    process.stderr.write(`warning: ${code}: the resuming section could not be printed; print it with node ${shellPath(fileURLToPath(import.meta.url))} reference --at='${at}'\n`);
  } catch (err) {
    process.stderr.write(`warning: reference-unreadable: the resuming section could not be printed; print it with node ${shellPath(fileURLToPath(import.meta.url))} reference --at='${at}' (${err.message})\n`);
  }
}

/**
 * `subrun-path` reports like `resume-check`: the whole result as JSON on stdout,
 * exit 1 on a refusal, and a drifted definition as a `warning:` line on stderr.
 */
async function runSubrunPath(flags) {
  if (!flags.state) throw new UsageError('subrun-path needs --state');
  if (!flags.node) throw new UsageError('subrun-path needs --node');
  const module = await loadModule(VERBS['subrun-path'].module);
  const locate = entryOf(module, 'subrunPath', VERBS['subrun-path'].module);
  const { warnings = [], ...result } = locate({ state: flags.state, node: flags.node });
  report(result);
  for (const warning of warnings) process.stderr.write(`warning: ${warning}\n`);
  return result.ok ? EXIT.OK : EXIT.REJECTED;
}

/**
 * `subrun-handoff` reports each write it made as `write-state` reports one —
 * the child's freeze opening its dashboard as any freeze does — then, after a
 * blank line, its closing: `waiting:`, `started:` or `stopped:` as the module
 * spells it, or the walk `write-state --next` prints after its last write. A
 * child started under a terminal driver runs in this session, so the walk of
 * the child follows its `started:` line. A refusal is JSON on stdout, like
 * `subrun-path`, after the writes that landed before it.
 */
async function runSubrunHandoff(flags) {
  if (!flags.state) throw new UsageError('subrun-handoff needs --state');
  if (!flags.node) throw new UsageError('subrun-handoff needs --node');
  const at = flags.at === undefined ? null : flags.at;
  if (at !== null && (at.length !== 1 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(at[0]))) {
    throw new UsageError('subrun-handoff takes one --at, the wake-up line\'s UTC stamp (YYYY-MM-DDTHH:MM:SSZ)');
  }
  const module = await loadModule(VERBS['subrun-handoff'].module);
  const state = await loadModule(VERBS['write-state'].module);
  if (refusedForEditions(state, flags)) return EXIT.REJECTED;
  const handoff = entryOf(module, 'subrunHandoff', VERBS['subrun-handoff'].module);
  const result = handoff({ state: flags.state, node: flags.node, at: at === null ? null : at[0] });
  for (const { target, result: written } of result.writes) {
    if (written.banner) written.banner = state.bannerAfterOpen(written.banner, await openAfter({ state: target }));
    reportWrite(written, {}, 'writeRefused');
  }
  for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
  if (!result.ok) {
    report({ ok: false, code: result.code, message: result.message });
    return EXIT.REJECTED;
  }
  if (result.next) {
    await walkAndPrint(flags.state, result.next);
    return EXIT.OK;
  }
  process.stdout.write(`\n${result.line}\n`);
  if (result.child) await walkAndPrint(result.child, null);
  return EXIT.OK;
}

/**
 * `import` reports like `subrun-path`: the whole result as JSON on stdout. A
 * call that copied at least one source succeeded, exit 0, each source it
 * skipped still listed under `skipped` and also one `warning:` line on stderr,
 * so a partial import does not read as a failure; exit 1 only on a refusal or
 * when nothing was copied. One source is all `--as` can rename, and a name,
 * never a path: anything else is a usage error.
 */
async function runImport(flags) {
  if (!flags.state) throw new UsageError('import needs --state');
  if (!flags.to) throw new UsageError('import needs --to');
  if (!(flags.from || []).length) throw new UsageError('import needs at least one --from');
  if (flags.as !== undefined) {
    if (flags.from.length !== 1) throw new UsageError('import takes --as with exactly one --from');
    if (/[\\/]/.test(flags.as) || flags.as === '.' || flags.as === '..') {
      throw new UsageError('import takes --as as a file or folder name, not a path');
    }
  }
  const module = await loadModule(VERBS.import.module);
  const copy = entryOf(module, 'importContext', VERBS.import.module);
  const result = copy({ state: flags.state, to: flags.to, from: flags.from, as: flags.as ?? null });
  report(result);
  if (!result.ok) return EXIT.REJECTED;
  for (const skipped of result.skipped) process.stderr.write(`warning: ${skipped.code}: ${skipped.message}\n`);
  return EXIT.OK;
}

/**
 * `dispatch-model` reports like `node-brief`: the text on stdout, a refusal on
 * stderr with its code first at exit 1, and a finding about the project's
 * config.yml as one `warning:` line each, exit 0.
 */
async function runDispatchModel(flags) {
  if (!flags.host) throw new UsageError(`dispatch-model needs ${hostsText(host => `--host=${host}`)}`);
  const module = await loadModule(VERBS['dispatch-model'].module);
  const subagents = await loadModule('subagents.mjs');
  if (!HOSTS.includes(flags.host)) throw new UsageError(`--host is ${hostsText()}, not "${flags.host}"`);
  const agents = String(flags.agent ?? '').split(',').map(each => each.trim()).filter(Boolean);
  if (!agents.length) throw new UsageError('dispatch-model needs --agent, one name or several joined by commas');
  if (flags.tier !== undefined && !subagents.LADDER.includes(flags.tier)) {
    throw new UsageError(`--tier is ${subagents.LADDER.slice(0, -1).join(', ')} or ${subagents.LADDER.at(-1)}, not "${flags.tier}"`);
  }
  if (flags.node && !flags.state) throw new UsageError('dispatch-model takes --node only with --state: outside a run there is no node to scope by');
  const resolve = entryOf(module, 'dispatchModel', VERBS['dispatch-model'].module);
  const result = resolve({ state: flags.state ?? null, agents, node: flags.node ?? null, tier: flags.tier ?? null, host: flags.host });
  if (!result.ok) {
    for (const error of result.errors) process.stderr.write(`${error.message}\n`);
    return EXIT.REJECTED;
  }
  process.stdout.write(result.text);
  for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
  return EXIT.OK;
}

/**
 * `review-brief` reports like `finding-brief --patch-file`: the written
 * file's path on stdout, a refusal on stderr with its code first at exit 1,
 * and each part it could not fill as one `warning:` line, exit 0.
 */
async function runReviewBrief(flags) {
  const where = runFlags(flags, 'review-brief');
  if (flags['task-path'] !== undefined && flags.base === undefined) {
    throw new UsageError('review-brief --task-path needs --base, the commit the work started from: outside a run there is no recorded base');
  }
  const cycle = cycleOf(flags, 'review-brief');
  const recheck = flags.recheck ?? null;
  const fixedIssues = flags['fixed-issues'] === undefined ? [] : idsOf(flags['fixed-issues']);
  const fixScope = flags['fix-scope'] === undefined ? [] : pathsOf(flags['fix-scope']);
  if (recheck !== null && !['tests-only', 'reviews', 'fix'].includes(recheck)) {
    throw new UsageError(`--recheck is tests-only, reviews or fix, not "${recheck}"`);
  }
  if (flags.refresh && (recheck !== null || flags.base !== undefined || flags['fixed-issues'] !== undefined || flags['fix-scope'] !== undefined)) {
    throw new UsageError('review-brief --refresh re-reads the test result of an existing brief, and takes no --recheck, --fixed-issues, --fix-scope or --base');
  }
  if (recheck === 'fix' && flags['fix-scope'] === undefined) {
    throw new UsageError('review-brief --recheck=fix needs --fix-scope, the files the fix was handed: a fix that leaves them is re-checked in full');
  }
  if (recheck !== 'fix' && (recheck === null) !== (flags['fixed-issues'] === undefined)) {
    throw new UsageError('review-brief takes --recheck and --fixed-issues together: the kind of re-check and the issue numbers it re-checks');
  }
  if (recheck === null && flags['fix-scope'] !== undefined) {
    throw new UsageError('review-brief takes --fix-scope only with --recheck: it is the scope a re-check stays inside');
  }
  const module = await loadModule(VERBS['review-brief'].module);
  const build = entryOf(module, 'reviewBrief', VERBS['review-brief'].module);
  const result = build({ ...where, base: flags.base ?? null, cycle, recheck, fixedIssues, fixScope, refresh: flags.refresh === true, pluginRoot: PLUGIN_ROOT });
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    return EXIT.REJECTED;
  }
  process.stdout.write(`${result.file}\n`);
  for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning}\n`);
  return EXIT.OK;
}

/**
 * `findings-merge` reports like `resume-check`: the result as JSON on stdout,
 * a refusal's code first on stderr at exit 1, and each file or finding it
 * skipped as one `warning:` line, exit 0.
 */
async function runFindingsMerge(flags) {
  const where = runFlags(flags, 'findings-merge');
  const module = await loadModule(VERBS['findings-merge'].module);
  const merge = entryOf(module, 'findingsMerge', VERBS['findings-merge'].module);
  const { warnings = [], ...result } = merge({ ...where, cycle: cycleOf(flags, 'findings-merge') });
  report(result);
  if (!result.ok) for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  for (const warning of warnings) process.stderr.write(`warning: ${warning}\n`);
  return result.ok ? EXIT.OK : EXIT.REJECTED;
}

/**
 * `project-profile` reports like `findings-merge`: the result as JSON on
 * stdout — the action, the file, the fields written and the block — a
 * refusal's code first on stderr at exit 1, and each field it could not write
 * as one `warning:` line, exit 0. The project root is the engine's own. The
 * profile comes on stdin or, with `--patch-file`, from the profile file
 * (`profileFileOf`), deleted once the write landed and kept on a refusal.
 */
async function runProjectProfile(flags) {
  const module = await loadModule(VERBS['project-profile'].module);
  const write = entryOf(module, 'writeProfile', VERBS['project-profile'].module);
  const graph = await loadModule(VERBS.validate.module);
  const root = entryOf(graph, 'projectRoot', VERBS.validate.module)();
  const input = await readInput(flags, 'the detected profile', { fileOf: profileFileOf(root), place: `.maister/${PROFILE_FILE}` });
  const { warnings = [], ...result } = write({ root, detected: input.document, fill: flags.fill === true });
  report(result);
  if (result.ok) consume(input);
  if (!result.ok) for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
  for (const warning of warnings) process.stderr.write(`warning: ${warning}\n`);
  return result.ok ? EXIT.OK : EXIT.REJECTED;
}

/**
 * `reference` prints the sections asked for, as text; a refusal's code first
 * on stderr at exit 1, nothing on stdout.
 */
async function runReference(flags) {
  if (!(flags.at || []).length) throw new UsageError('reference needs --at: <file>, or <file> § <heading>, a Markdown file of the plugin');
  const module = await loadModule(VERBS.reference.module);
  const print = entryOf(module, 'reference', VERBS.reference.module);
  const result = print({ ats: flags.at, pluginRoot: PLUGIN_ROOT });
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    return EXIT.REJECTED;
  }
  process.stdout.write(result.text);
  return EXIT.OK;
}

/**
 * `scratch-dir` prints the new directory's absolute path as its one stdout
 * line, with `/` on Windows too, so the caller copies it as printed into a
 * command; a refusal's code first on stderr at exit 1.
 */
async function runScratchDir(flags) {
  if (typeof flags.for !== 'string' || flags.for === '') throw new UsageError('scratch-dir needs --for: what the directory holds, a kebab label');
  const module = await loadModule(VERBS['scratch-dir'].module);
  const make = entryOf(module, 'scratchDir', VERBS['scratch-dir'].module);
  const graph = await loadModule(VERBS.validate.module);
  const root = entryOf(graph, 'projectRoot', VERBS.validate.module)();
  const result = make({ label: flags.for, state: flags.state ?? null, root });
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    return EXIT.REJECTED;
  }
  process.stdout.write(`${slashPath(result.path)}\n`);
  return EXIT.OK;
}

/**
 * `runner-result` reports like `findings-merge`: the written result as JSON on
 * stdout, a refusal's code first on stderr at exit 1 with the patch file kept
 * for correcting, and the patch file deleted once the result landed.
 */
async function runRunnerResult(flags) {
  if (!flags.state) throw new UsageError('runner-result needs --state');
  if (!flags.node) throw new UsageError('runner-result needs --node: the node the runner ran for');
  const module = await loadModule(VERBS['runner-result'].module);
  const runner = runnerOf(flags, 'runner-result', module);
  const input = await readInput(flags, 'the runner result');
  const write = entryOf(module, 'runnerResult', VERBS['runner-result'].module);
  const result = write({ state: flags.state, node: flags.node, document: input.document, runner });
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    return EXIT.REJECTED;
  }
  if (input.file) consumeFile(input.file);
  process.stdout.write(`${JSON.stringify(result.result, null, 2)}\n`);
  return EXIT.OK;
}

/**
 * `runner-step` prints the node's next step as one JSON object; a refusal's
 * code first on stderr at exit 1, and each file it could not use as one
 * `warning:` line, exit 0.
 */
async function runRunnerStep(flags) {
  if (!flags.state) throw new UsageError('runner-step needs --state');
  if (!flags.node) throw new UsageError('runner-step needs --node: the node that is running the loop');
  const module = await loadModule(VERBS['runner-step'].module);
  const runner = runnerOf(flags, 'runner-step', module);
  const step = entryOf(module, 'runnerStep', VERBS['runner-step'].module);
  const result = step({ state: flags.state, node: flags.node, answered: flags.answered === true, runner });
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    return EXIT.REJECTED;
  }
  process.stdout.write(`${JSON.stringify(result.step)}\n`);
  for (const warning of result.warnings || []) process.stderr.write(`warning: ${warning}\n`);
  return EXIT.OK;
}

/**
 * `in-flight` prints the record as written; a refusal's code first on stderr
 * at exit 1, nothing written.
 */
async function runInFlight(flags) {
  if (!flags.state) throw new UsageError('in-flight needs --state');
  if (!flags.node) throw new UsageError('in-flight needs --node: the node whose loop sends the agents');
  const module = await loadModule(VERBS['in-flight'].module);
  const runner = runnerOf(flags, 'in-flight', module);
  const pairs = name => {
    if (flags[name] === undefined) return null;
    if (typeof flags[name] !== 'string') throw new UsageError(`in-flight --${name} takes <id>:<value>[,<id>:<value>…]`);
    return flags[name].split(',').filter(Boolean).map(item => {
      const at = item.indexOf(':');
      return at < 0 ? [item, undefined] : [item.slice(0, at), item.slice(at + 1)];
    });
  };
  const ended = flags.ended === undefined ? null
    : typeof flags.ended === 'string' ? flags.ended.split(',').filter(Boolean) : [];
  const write = entryOf(module, 'inFlight', VERBS['in-flight'].module);
  const result = write({ state: flags.state, node: flags.node, runner, record: pairs('record'), agents: pairs('agents'), ended });
  if (!result.ok) {
    for (const reason of result.errors || []) process.stderr.write(`${reason.message ?? reason}\n`);
    return EXIT.REJECTED;
  }
  process.stdout.write(`${JSON.stringify({ file: result.file, agents: result.agents }, null, 2)}\n`);
  return EXIT.OK;
}

/** The loop `--runner` names, verification's when it is absent. */
function runnerOf(flags, verb, module) {
  if (flags.runner === undefined) return 'verification';
  if (typeof flags.runner !== 'string' || !module.RUNNERS.includes(flags.runner)) {
    throw new UsageError(`${verb} --runner must be one of ${module.RUNNERS.join(', ')}`);
  }
  return flags.runner;
}

/** `--state` in a run or `--task-path` outside one: exactly one of them. */
function runFlags(flags, verb) {
  if ((flags.state === undefined) === (flags['task-path'] === undefined)) {
    throw new UsageError(`${verb} needs --state (the run's orchestrator-state.yml) or --task-path (a task directory outside a run), one of them`);
  }
  return flags.state !== undefined ? { state: flags.state, taskPath: null } : { state: null, taskPath: flags['task-path'] };
}

function cycleOf(flags, verb) {
  if (flags.cycle === undefined) return null;
  if (!/^[1-9]\d*$/.test(flags.cycle)) throw new UsageError(`${verb} takes --cycle as a cycle number, 1 or more`);
  return Number(flags.cycle);
}

/** `--fixed-issues=3,7`: issue numbers as the merged findings number them. */
function idsOf(value) {
  const list = String(value).replace(/\s+/g, '');
  if (!/^[1-9]\d*(?:,[1-9]\d*)*$/.test(list)) throw new UsageError('--fixed-issues takes issue numbers separated by commas');
  return [...new Set(list.split(',').map(Number))];
}

/** `--fix-scope=src/a.mjs,src/forms/`: repository paths, a trailing `/` holding a folder. */
function pathsOf(value) {
  const list = String(value).split(',').map(each => each.trim()).filter(Boolean);
  if (!list.length) throw new UsageError('--fix-scope takes repository paths separated by commas');
  return [...new Set(list)];
}

const RUNNERS = {
  validate: runValidate,
  resolve: runResolve,
  diagram: runDiagram,
  locate: runLocate,
  'wave-start': runWaveStart,
  'group-done': runGroupDone,
  'write-state': runWriteState,
  'gate-request': runGateRequest,
  'gate-answer': runGateAnswer,
  'gate-prepare': runGatePrepare,
  'gate-revise': runGateRevise,
  'ask-again': runAskAgain,
  'move-base': runMoveBase,
  'update-branch-result': runUpdateBranchResult,
  'run-complete': runRunComplete,
  'prior-context': runPriorContext,
  'run-context': runRunContext,
  'node-brief': runNodeBrief,
  'gate-brief': runGateBrief,
  'area-brief': runAreaBrief,
  'finding-brief': runFindingBrief,
  'resume-check': runResumeCheck,
  'subrun-path': runSubrunPath,
  'subrun-handoff': runSubrunHandoff,
  import: runImport,
  'sync-plan': runSyncPlan,
  'draw-pages': runDrawPages,
  'dispatch-model': runDispatchModel,
  'review-brief': runReviewBrief,
  'browser-scenarios': runBrowserScenarios,
  'findings-merge': runFindingsMerge,
  'project-profile': runProjectProfile,
  'runner-result': runRunnerResult,
  'runner-step': runRunnerStep,
  'in-flight': runInFlight,
  'scratch-dir': runScratchDir,
  'state-digest': runStateDigest,
  reference: runReference,
};

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

/** The verbs that move a run on, each refused before it does anything while a choice is open again. */
const MOVING = new Set(['node-brief', 'gate-brief', 'gate-request', 'gate-revise', 'move-base', 'wave-start', 'group-done', 'subrun-handoff', 'runner-step', 'run-complete']);

async function main() {
  const { verb, flags } = parseArgs(process.argv.slice(2));
  // `--help`: the named verb's usage line, or every verb's, and nothing run.
  if (flags.help === true) {
    const verbs = verb !== null && Object.hasOwn(USAGE, verb) ? [verb] : Object.keys(USAGE);
    process.stdout.write(`${verbs.map(usageLine).join('\n')}\n`);
    return EXIT.OK;
  }
  if (verb === null) {
    throw new UsageError(`a verb is required: ${Object.keys(VERBS).join(', ')}`);
  }
  if (!Object.hasOwn(VERBS, verb)) {
    throw new UsageError(`unknown verb "${verb}": expected one of ${Object.keys(VERBS).join(', ')}`);
  }
  checkFlags(verb, flags);
  const held = !MOVING.has(verb) || flags['read-only'] === true ? null : entryOf(await loadModule('reopened.mjs'), 'verbHeld', 'reopened.mjs')(verb, flags);
  if (held !== null) {
    process.stderr.write(`${held}\n`);
    return EXIT.REJECTED;
  }
  return RUNNERS[verb](flags);
}

try {
  process.exitCode = await main();
} catch (err) {
  process.stderr.write(`${err instanceof UsageError ? 'usage' : 'workflow'}: ${err.message}\n`);
  const line = err instanceof UsageError ? usageLine(askedVerb) : null;
  if (line !== null) process.stderr.write(`${line}\n`);
  process.exitCode = EXIT.INTERNAL;
}
