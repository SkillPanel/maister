/**
 * The mockup studio's folder verbs: the bookkeeping of one turn, which writes
 * exactly one new version under `<task_path>/<output_subdir>/`.
 *
 *   node <path to this file> begin  --task-path=<dir> [--subdir=<rel>] [--against=<vNNN>]
 *                                   [--pack=<dir>] [--existing=<name>,<name>] [--record=<abs path>]
 *   node <path to this file> finish --task-path=<dir> [--subdir=<rel>] --version=<vNNN>
 *                                   [--preview] [--index=<rel to task path>] [--record=<abs path>]
 *                                   [--pack=<dir>] [--root=<project root>]
 *
 * Exec form, no shebang, zero dependencies, `node:` builtins only, Node >= 20.
 * `--subdir` defaults to `analysis/mockups`; it is relative to the task path
 * and may not leave it.
 *
 * `begin` allocates the version: one above the highest number among the
 * `versions/` folders and the index entries, so an abandoned `begin` leaves a
 * gap and is never reused. It creates `versions/` when missing, then the
 * version folder with an exclusive, non-recursive mkdir. `--against` defaults
 * to the index's `latest` (null on a first turn), never a clickable version. It prints
 * `{ok, version, version_dir, against, against_scope, against_fidelity, first, screens: [{slug, title, existing?, base?, phone?, notes?}],
 * reuse, references, unreferenced, shell_browser}`,
 * the screens being `against`'s (none for a written version) and `reuse` the
 * reuse hints the new version carries when its turn sends none. `against_scope`
 * is the absolute path of `against`'s `scope.md` when `against` is a written
 * version (format scope), and null otherwise, whatever the new turn's format:
 * a written round starts from it, a screens round reads it as what the
 * screens must show. `against_fidelity` is the fidelity `against`'s manifest
 * records, null on a first turn: a turn given no fidelity carries on at it,
 * so a note on a prototype draws the next prototype and never a sketch in
 * its place. `shell_browser` is the shell browser tool the
 * look pass can use, found by the two probes `browser-tools.md` names
 * (`lib/browser-probe.mjs`): `"playwright-cli"`, `"npx playwright cli"` or null.
 * It is handed to the turn as a fact, so the look pass never judges from a tool
 * list alone; a probe that fails reads as null and never refuses.
 *
 * `begin` then makes the version's drawing folder `.draw/` (non-recursive) and,
 * when `against` is an html version, seeds the version stylesheet `style.css`
 * from it (`stylesheetSeed` in `lib/versions.mjs`): its `style.css` byte for
 * byte, else its `.mockups.json` styles merged by selector, else its pages'.
 * Reading a seed source never refuses. It prints `stylesheet` (the absolute
 * `style.css`, seeded or not), `draw_dir` and `stylesheet_seed` (`style.css`,
 * `.mockups.json`, `pages` or null). A fault writing either is
 * `folder-unwritable`, and the version folder is left as a gap.
 *
 * `begin` refuses a turn that no run records on a folder that keeps a record.
 * A `mockup-studio` run's record folder, `.maister/tasks/mockup-studio/<name>`
 * holding a run's state, has a record and a dashboard of its turns, so a turn
 * on it belongs to a run: the run's step passes `--record`, the absolute path
 * of the `turn-result.json` in its own run folder, the value `finish` takes.
 * On such a folder a call with no `--record`, or with one whose folder holds
 * no run's state, is refused `turn-unrecorded` before anything is allocated,
 * and the message says how the turn is started. On any other folder the flag
 * changes nothing and is never needed.
 *
 * `begin` also hands the turn the references it starts from. With `--pack`,
 * the grounding pack, and `--existing`, the comma-separated names of the
 * existing screens the turn changes, `references` lists
 * `{slug, title, file, for}` for each reference of the pack one of those names
 * matches (`for`, the names; the matching rule is `ground-status`'s) and for
 * each one a screen of `against` names as its `base`, and `unreferenced` lists
 * the names no reference matches. `file` is the page's absolute path. A pack
 * that is missing or cannot be read gives no reference and never refuses.
 *
 *   node <path to this file> ground-clear  --pack=<dir>
 *   node <path to this file> ground-seal   --pack=<dir> [--root=<project root>]
 *   node <path to this file> ground-add    --pack=<dir> [--root=<project root>]
 *   node <path to this file> ground-clear  --pack=<dir> --plan [--root=<project root>] [--existing=<names>] [--all] [--narrow]
 *   node <path to this file> ground-frame  --pack=<dir> [--root=<project root>]
 *   node <path to this file> ground-status --pack=<dir> [--root=<project root>] [--state=<run state>] [--existing=<names>] [--all]
 *   node <path to this file> ground-ask    --pack=<dir> [--root=<project root>] [--existing=<names>] [--all]
 *   node <path to this file> ground-diff   --pack=<dir> [--root=<project root>] [--existing=<names>]
 *   node <path to this file> ground-reseal --pack=<dir> [--root=<project root>]
 *
 * Between `begin` and `finish`, the turn writes its input file, `versions/<vNNN>/.turn.json`
 * (the `TURN_FILE` shape in `lib/shapes.mjs`), with its own file tool — and,
 * for prototype fidelity, `frames.mjs export` writes `.frames.json` beside it.
 * Both are read by the input-file rule: one fixed name in one fixed place,
 * never a link. A written version (format scope) is the `scope.md` the turn
 * writes beside `.turn.json`, read by the same rule and kept, since it is the
 * version.
 *
 * An html sketch is drawn as files: `.turn.json` lists `groups` and holds no
 * `screens`; each group's screens are `.draw/<group>.json` (`GROUP_FILE`), each
 * screen drawn whole has its markup alone in `.draw/<slug>.html`, a group may
 * add rules in `.draw/<group>.css`, and `style.css` is the version stylesheet.
 * Each is read by the input-file rule at a name made from a group id or a slug
 * checked first, decoded strictly as UTF-8; anything in `.draw/` that is not a
 * regular file is refused. A screen with `from` takes the markup of the screen
 * it names, one level only, and its `existing` and `base` unless it gives its
 * own. The stylesheet is `style.css` then each group's css in group order, and
 * each sent screen's page inlines only the rules it can use (`lib/assemble.mjs`).
 * `finish` warns `stylesheet-drift` of a carried screen a stylesheet change
 * reaches, `style-override` of a group's rule that redefines a key `style.css`
 * defines, and `draw-file-unread` of a file under `.draw/` it did not read.
 *
 * `finish` resolves the version's screens — `against`'s, when it has the same
 * format, minus `drop`, with each sent screen replacing the one of the same
 * slug or adding a new one — and computes which changed. With `--preview` it
 * renders the pages, the gallery and the manifest into the version folder
 * only and keeps the input files. Otherwise, holding the lock
 * `versions/.lock`, it writes in this order: the pages, gallery and manifest;
 * the index entry (with its `format`) and `latest`; the flat latest view, its
 * `.mockups.json` written from the resolved screens in memory (a version keeps
 * no copy: carry-over reads a version written before that from its
 * `.mockups.json`, and any other from its pages, `lib/versions.mjs`); the
 * viewer's data and then its shell in the folder's root
 * (`LAYOUT.viewer`, whatever the format; a preview writes neither); the INDEX
 * rows (with `--index`); the run record (with `--record`); then it deletes the
 * input files and `.draw/`. Right after the index entry, an html sketch's
 * joined stylesheet is written to its `style.css`, and any other version's
 * `style.css` is removed; a preview writes and removes neither. A published html version's gallery hands over to the shell at
 * that version; a preview's does not. It prints the turn result plus
 * `values`, the run record ready to record: lists comma-joined, `notes_count`
 * a decimal string. Publishing an html version, it also prints
 * `pictures: {due}`, the pictures the manifest declares: printed only, never
 * part of the result, the values or the run record, it says the turn is not
 * over at `finish` and still owes its pictures step (`capture`, below). Entries
 * already in the index are never rewritten.
 *
 * A sent screen may name the existing screen it changes (`existing`) and the
 * reference it was built from (`base`); both go to the manifest and are
 * carried over with the screen. With `--pack`, a sent screen's `base` must be
 * a reference the pack records, with its page, or `finish` refuses
 * `turn-file-malformed`; the page is copied into the version as
 * `base/<base>.html`, on a preview too, and a carried screen's copy is carried
 * from `against`. A version that holds a screen with `existing` and no `base`
 * records the degraded reason `reference-missing`, whatever `.turn.json`
 * says, and when `.turn.json` does not say it, `finish` prints
 * `warnings: [{code: "base-missing", screens}]` naming the sent ones: the turn
 * gives them a base, or records the reason and names them in its notes. With
 * `--pack`, a sent screen that names no `existing` while its title or slug
 * folds to a reference of the pack is warned of too, as
 * `{code: "existing-missing", screens, references: [{screen, reference}]}`:
 * it draws a screen the product has and records none. The match is the one
 * `begin` makes for a named screen, never a likeness. `warnings` is printed
 * only, never recorded. With `--pack` and a pack it can read, a changed
 * screen whose `base` the pack holds stale against the project at `--root`
 * (default the working directory) is marked `base_stale` in the manifest, and
 * the gallery names those reference pages in one header line: a turn draws on
 * the pack as it is, and `--ground` checks or redraws it.
 *
 * A sent screen may name its phone version (`phone`): the slug of another
 * screen of the same version, drawn at a phone's width. It goes to the
 * manifest and is carried over with the screen. A sent screen that names
 * itself, or a slug the resolved version does not hold, is refused
 * `phone-unknown`; a carried screen whose phone screen this turn dropped
 * loses the key, so a manifest never names a screen its version lacks.
 *
 * The manifest also says what a viewer reads first. Every screen of an html
 * version names its bare page (`page`) and its picture (`captures`, at the
 * phone width for a screen another names as `phone`, else the desktop width);
 * a screen's `notes`, folded to one line, is carried with an unchanged
 * screen. A version's `reuse` is the list `.turn.json` sends, else the one of
 * the version built on; its `areas` are the ones `.turn.json` sends, or on a
 * clickable version that sends none those of the version it links to, never
 * carried, and `finish` refuses `turn-file-malformed` an area that names a
 * screen the version does not hold, a phone version or a screen twice, or an
 * id that is not a slug or is repeated.
 *
 * A prototype turn may make one option of the version it builds on clickable:
 * `clickable` in `.turn.json`, `<area id>/<option id>`, needs `fidelity:
 * prototype` in the html format and `against`, and names an option of
 * `against`'s manifest `areas`; any other is refused `turn-file-malformed`.
 * `finish` writes the link to the manifest and the index entry as
 * `{version, area, option}`. A clickable version leaves the index's `latest`
 * where it was and writes no flat view and no INDEX rows, and `begin`'s
 * default `against` is the latest version that is not a clickable one.
 *
 * For a written version `finish` reads `scope.md`, ignores `screens`, `drop`
 * and `scope` in `.turn.json`, and checks the scope's marks against
 * `against`'s stripped `scope.md` when `against` is a written version, or
 * refuses any mark otherwise (`lib/written-scope.mjs`). It records
 * `fidelity: sketch`, a null grounding digest, not stale, `screens: []` and the
 * manifest's `sections`, whatever `.turn.json` holds; `changed` holds the slugs
 * of the sections holding a mark. It renders `index.html` and writes no
 * `.mockups.json`. The flat view then holds `scope.md` alone: the previous
 * latest's pages, the flat `.mockups.json` and `ascii-mockups.md` are removed.
 * A screens version removes a flat `scope.md`.
 *
 * Once a publishing `finish` of an html or a written version has printed its
 * result, it opens that version's page for a person at the terminal:
 * `openGallery` below says when. A preview and an ascii version open nothing. This is best
 * effort and records nothing; whatever happens to the opener, the turn's result
 * and exit code are the ones already decided.
 *
 * `ground-clear` starts a build of the grounding pack: it deletes every entry
 * of the pack folder but `grounding.json` and `.gitignore` (other dot-files
 * included, so a stale `.sources.json` goes too), creating the folder when it
 * is missing, writes the start marker `<pack>/.build-started`, and makes sure
 * `<pack>/.gitignore` lists the marker and `.sources.json`; it prints `{ok,
 * pack, cleared, started}`. A folder that holds entries but neither
 * `grounding.json` nor a marker is not a pack, and nothing in it is deleted.
 *
 * `ground-seal` reads `<pack>/.sources.json` (`SOURCES_FILE`, the input-file
 * rule), hashes each source and image under `--root` (default the working
 * directory), writes `<pack>/grounding.json`, deletes the input and the start
 * marker; it prints `{ok, digest, sources, images}`. A pack sealed before is
 * sealed again only when it was cleared for this build: with no marker it is
 * refused as `pack-not-cleared` — whatever the files' times, so a clone or a
 * checkout, which dates every file now, proves nothing — and a pack file older
 * than the marker, one copied back with its times kept, is refused as
 * `pack-not-rebuilt`. The marker is a dot-file, so it is in no digest and
 * `ground-status` never reads it; the seal removes it, so it is never
 * committed. `ground-status` writes nothing: it prints
 * `{ok, status, pack, digest, schema_version, plugin_schema_version, reasons,
 * changed, gone}` with `status` fresh, stale or missing, `reasons` from
 * source-changed, source-gone, schema-older, schema-newer (which never stales a
 * pack), frame-stale and page-stale (a page a narrow build left behind the
 * frame, or behind sources of its own), `changed` and `gone` the source paths. Images and time never
 * make a pack stale. With `--state`, a workflow run's `orchestrator-state.yml`,
 * it also prints `base`, the run's recorded `task.base_commit.sha` (null when
 * the run recorded none), and `touched`, the recorded sources the run changed
 * since that commit (empty with no pack or no base). The hashing rules live in
 * `lib/grounding.mjs`.
 *
 * The pack records which sources back which screen. `.sources.json` may list
 * `references`, one `{slug, title, sources}` per reference page
 * `reference/<slug>.html`: `ground-seal` refuses one with no page, no source
 * or a slug used twice (`sources-file-malformed`), hashes each of its sources
 * that `sources` does not list as a `screen` source, and writes the list into
 * `grounding.json`. `ground-status` prints `references`, each recorded one as
 * `{slug, title, sources, stale}`, stale when one of its own sources changed or
 * went. With `--existing`, the comma-separated names of the existing screens a
 * turn changes, it also prints `existing`: `{matched: [{name, reference}],
 * unmatched: [name], stale, sources, stale_pages}`, where `sources` are the changed or gone
 * sources that back a matched screen (its reference's own, and the shell,
 * theme, tokens and lockfile sources, which back every screen), `stale` is
 * whether there is one, or the pack's schema is older than the plugin's, and
 * `stale_pages` the matched references that are stale.
 *
 * Every `ground-status` also prints `plan` (`GROUND_PLAN`, worked out by
 * `groundPlan` in `lib/grounding.mjs`): what `--ground` would draw, scoped to
 * the `--existing` names, a full rebuild with `--all` and no names. `ground-clear
 * --plan` works out the same plan and clears only what it draws — everything
 * for `full`, the pages it redraws (and `strings/` when it draws the strings)
 * for `refresh`, nothing for `none` — and keeps the plan in the marker. Each
 * drawing agent then writes its own `<pack>/.sources/<group>.json`
 * (`SOURCES_PART`), which `ground-seal` reads with `.sources.json`. Under a
 * refresh plan the seal requires every planned page drawn since the clear or
 * dropped, refuses a reference the plan does not draw, hashes again only the
 * sources of the pages drawn (and the i18n sources when the strings were),
 * and keeps every other hash as sealed. A strings file written since the clear,
 * with a page whose copy changed, counts as strings drawn.
 * Every seal records `last_build` in
 * `grounding.json` and prints it as `build`, with `stale`, the pages still
 * out of date after it. `ground-ask` prints the question
 * tool's call for the one question `--ground` asks a person, before a full
 * rebuild of a pack that is there, and refuses `ground-no-question` when the
 * plan asks none; it writes nothing.
 *
 * `ground-add` gives a sealed pack one more reference without a rebuild. It
 * reads `<pack>/.reference.json` (`REFERENCE_FILE`, the input-file rule) for
 * the page the turn wrote at `reference/<slug>.html`, hashes the sources it
 * names, records the reference, recomputes the digest over the pack as it now
 * is and deletes the input; it prints `{ok, digest, reference, references,
 * sources}`. Every hash recorded before is kept as it was sealed, so adding
 * never makes a stale pack read fresh. It refuses a pack with no
 * `grounding.json` or with a build under way (`pack-unsealed`), a slug the
 * pack already records or a page that is not there
 * (`reference-file-malformed`), and a source the pack records with other
 * content (`source-changed`): that pack is stale for the screen, which the
 * turn draws without its reference; `--ground` checks or redraws the pack, and
 * a later turn adds the page.
 *
 * `ground-diff` and `ground-reseal` are the check `--ground` makes before it
 * redraws. `ground-diff` refuses a pack with no `grounding.json` or with a
 * build under way (`pack-unsealed`), removes any check an earlier call left,
 * and for each stale page whose change is its own screen sources alone
 * (`checkablePages`; only the pages `--existing` names, when given) writes
 * `<pack>/.diffs/<slug>.diff`: per changed source, git's diff, with no index,
 * between the content the source was sealed with (`git cat-file`) and the
 * file now, both read as text the way the hashes read it, the headers naming
 * the source. It records which hashes each diff was taken between in
 * `<pack>/.diff-check.json` (`DIFF_CHECK_FILE`) and prints `{ok, pages:
 * [{slug, title, page, diff, lines}], unchecked: [{slug, why}], groups: [{id,
 * pages}], agents}`: the pages to check, split into at most `MAX_DRAWERS`
 * groups `check-1`, `check-2`, …, one checking agent each, and every other
 * stale page with why it is drawn again unchecked (`UNCHECKED_REASONS`: a
 * frame, a page or a source a diff cannot speak for, a binary file, a sealed
 * content git does not hold, or more than `DIFF_LINE_CAP` lines). With no page
 * to check it writes nothing. Each checking agent writes
 * `<pack>/.checks/<group>.json` (`CHECK_ANSWERS_FILE`).
 *
 * `ground-reseal` reads the check (`check-file-missing` when there is none) and
 * every answers file (`check-answers-malformed` when one is not its shape or
 * answers for a page the check did not take). A page answered `visible: false`
 * has the sources of its diff hashed again, so it reads fresh with no redraw,
 * and any other page that lists one of them is marked behind it
 * (`stale_sources`); a page answered visible, or not answered, stays stale.
 * Every source of a re-sealed page must still read as its diff was taken, or
 * the call is refused `diff-outdated`. It writes `grounding.json` with the
 * digest taken again and a `last_build` of kind `reseal` that lists the
 * re-sealed pages in `resealed`, merged with a re-seal already recorded, and
 * which the next seal carries; then it deletes the check's files and prints
 * `{ok, digest, resealed: [{slug, sources}], still_stale}`. The flags,
 * refusal texts and printed keys of both are `SCRIPT_VERBS` in
 * `lib/shapes.mjs`.
 *
 *   node <path to this file> capture --task-path=<dir> [--subdir=<rel>] [--version=<vNNN>]
 *                                    [--screens=<slug>,<slug>] --plan [--retake] | --check [--no-browser-tool | --browser-refused]
 *
 * `capture` pictures one published html version (`--version`, default the
 * index's `latest`), each screen in `--screens` or every screen, at the width
 * its manifest's `captures` declares; it starts no browser and no server, and
 * the turn's browser tool takes each picture between the two calls
 * (`lib/captures.mjs`). `--plan` makes the version's `captures/` folder,
 * copies the picture of a screen with `changed` false whose file is not there
 * from the version built on, and prints `{ok, call, version, parent,
 * captures_dir, copied: [{slug, width, file}], take: [{slug, width,
 * window_height, address, served, file}], present}`; with `--retake` (and
 * `--screens`) it copies nothing and lists every picture of the named screens.
 * `--check` holds each picture to its declared width, `CAPTURE.max_height`
 * and `CAPTURE.max_bytes`, and to showing something (one flat colour is
 * `blank`), removes a file that fails, and prints `{ok, call,
 * version, taken, copied, not_pictured: [{slug, width, file, reason}],
 * removed: [{slug, width, file, reason}], close,
 * summary}`, the reason one of `NOT_PICTURED_REASONS`, `removed` each file the
 * check removed for failing, `close` the pictures
 * lines of the turn's closing words and `summary` the one line a step's
 * summary carries, both sentences built from `PICTURE_LINES`; with `--no-browser-tool` a picture that
 * is not there is `no-browser-tool` rather than `missing`; with `--browser-refused`, the session's word that its
 * real browser call was refused, it is `browser-refused`, the probe neither runs nor overrules it, and
 * the switch is a usage error with `--no-browser-tool` or without `--check`. `--no-browser-tool` is the
 * session's word, and the check holds it to the probe `begin` reports as
 * `shell_browser`: when a shell browser tool is on the machine the check
 * refuses, `capture-browser-tool-found`, before it reads or removes a file,
 * so a version never records that reason beside a tool that was there. Neither of the two
 * or both, `--retake` without `--plan` and `--screens`, and `--no-browser-tool`
 * without `--check` are usage errors. Both calls exit 0 whenever they do not
 * refuse, take no lock and write nothing but PNG files under `captures/`. The
 * flags, switches, refusal texts and printed keys are `SCRIPT_VERBS.capture`
 * in `lib/shapes.mjs`.
 *
 *   node <path to this file> shell --task-path=<dir> [--subdir=<rel>]
 *
 * `shell` gives a mockups folder the viewer a publish writes, for a folder
 * whose versions were drawn before it existed: holding `versions/.lock`, it
 * writes the data file and then the shell (`lib/viewer-data.mjs`) and nothing
 * else, and prints `{ok, root, shell, data, latest, versions}`, `versions` the
 * number of versions the data lists. A folder with no `versions/index.json` is
 * refused `shell-folder-unknown`. The flags, the refusal text and the printed
 * keys are `SCRIPT_VERBS.shell`.
 *
 * Every file is written whole, through a temp and a rename
 * (`lib/canonical.mjs`), but for a picture `capture` copies byte for byte. The scripts return codes only and never command
 * text; the notes a person reads are written by the skill.
 *
 * Exit codes: 0 success, the JSON result on stdout; 1 refusal,
 * `{ok: false, code, message}` on stdout; 2 usage or an unexpected error, a
 * message on stderr. A refusal before publishing changes nothing outside the
 * version folder; one during publishing says what landed.
 *
 * Refusals owned:
 *   begin   turn-unrecorded, against-unknown, version-exists, index-malformed,
 *           folder-unwritable
 *   finish  version-unknown, version-published, turn-file-missing,
 *           turn-file-malformed, group-missing, from-unknown, region-unknown, slug-invalid,
 *           screens-empty, phone-unknown, scope-empty, scope-marks-invalid,
 *           index-locked, index-malformed, folder-unwritable
 *   ground-clear   not-a-pack, folder-unwritable
 *   ground-frame   frame-not-planned, sources-file-missing, sources-file-malformed,
 *                  folder-unwritable
 *   ground-seal    sources-file-missing, sources-file-malformed, source-missing,
 *                  pack-not-cleared, pack-not-rebuilt, folder-unwritable
 *   ground-add     reference-file-missing, reference-file-malformed, pack-unsealed,
 *                  source-missing, source-changed, grounding-malformed, folder-unwritable
 *   ground-status  grounding-malformed, base-unknown
 *   ground-ask     ground-no-question
 *   ground-diff    pack-unsealed, grounding-malformed, folder-unwritable
 *   ground-reseal  pack-unsealed, check-file-missing, check-answers-malformed,
 *                  diff-outdated, grounding-malformed, folder-unwritable
 *   capture        capture-version-unknown, capture-not-html, capture-undeclared,
 *                  capture-screen-unknown, capture-browser-tool-found, index-malformed,
 *                  folder-unwritable
 *   shell          shell-folder-unknown, index-locked, index-malformed, folder-unwritable
 * Every write fault, the write primitives' included, is `folder-unwritable`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Refusal, claimLock, commit, stamp } from '../../../lib/canonical.mjs';
import { anchoredFile, consume, readFileText } from '../../../lib/input-file.mjs';
import { openFile, optedOut } from '../../../lib/open-file.mjs';
import { runPlace } from '../../../lib/run-dirs.mjs';
import { startProgram } from '../../../lib/start-program.mjs';
import { SHIPPED_HOST, commandPrefix } from '../../../lib/host.mjs';
import { isTerminalDriver } from '../../workflow-engine/scripts/lib/driver.mjs';
import { askText, printedAsk } from '../../workflow-engine/scripts/lib/ask-record.mjs';
import { agyGateForm, callOf, codexGateForm, formOf, markedLabel, opencodeGateForm } from '../../workflow-engine/scripts/lib/checkpoint.mjs';
import { parse as parseState } from '../../workflow-engine/scripts/lib/state-read.mjs';
import {
  GROUNDING_FILE, MAX_DRAWERS, PACK_WIDE_KINDS, checkablePages, compare, compareFrame, digestOf, frameRecord, frameStaleOf, groundPlan, groupUnits, hashSource, holdsStalePages, hashesPackage, inside, blobHash,
  matchReferences, oldContent, packFiles, readGrounding, referenceStates, referencesOf, reseal, staleFor, touchedSince,
} from './lib/grounding.mjs';
import { rewriteIndex } from './lib/index-rows.mjs';
import { screenContent } from './lib/screen-content.mjs';
import { shellBrowser } from './lib/browser-probe.mjs';
import { checkCaptures, planCaptures } from './lib/captures.mjs';
import { filterStyles, joinStyles, markupNames, markupProblem, overrideKeys, replaceRegion, restyle, styleDrift, usesKey } from './lib/assemble.mjs';
import { mockupsJson, renderGallery, renderPage, renderScope } from './lib/render.mjs';
import { viewerData, viewerDataScript } from './lib/viewer-data.mjs';
import {
  CAPTURE, CHECK_ANSWERS_FILE, CHECK_ANSWERS_SHAPE, DIFF_CHECK_FILE, DIFF_LINE_CAP, FRAMES_FILE, FRAME_SHAPE, GROUNDING_SCHEMA_VERSION, GROUP_FILE, LAYOUT, PHONE_WIDTH, REFERENCE_FILE, SCRIPT_VERBS, SOURCES_FILE, SOURCES_PART, TURN_FILE, WORKFLOW_NAME,
  departures,
} from './lib/shapes.mjs';
import { assertSlug, isSlug, resolveSlugs } from './lib/slugs.mjs';
import {
  buildableLatest, isVersion, layout, nextVersion, published, readIndex, readManifest, readScope, readScreens, scopeText, stylesheetSeed, utf8,
  versionNumber, withEntry,
} from './lib/versions.mjs';
import { checkScope, parseScope } from './lib/written-scope.mjs';

const EXIT = { OK: 0, REFUSED: 1, INTERNAL: 2 };
const DEFAULT_SUBDIR = 'analysis/mockups';
const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'template.html');
const SHELL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'shell.html');
/** An html sketch's version stylesheet and its drawing folder, in the version folder (`LAYOUT.versions`). */
const STYLESHEET = 'style.css';
const DRAW_DIR = '.draw';

const VERBS = {
  begin: { values: ['task-path', 'subdir', 'against', 'pack', 'existing', 'record'], switches: [] },
  finish: { values: ['task-path', 'subdir', 'version', 'index', 'record', 'pack', 'root'], switches: ['preview'] },
  'ground-clear': { values: ['pack', 'root', 'existing'], switches: ['plan', 'all', 'narrow'] },
  'ground-frame': { values: ['pack', 'root'], switches: [] },
  'ground-seal': { values: ['pack', 'root'], switches: [] },
  'ground-add': { values: ['pack', 'root'], switches: [] },
  'ground-status': { values: SCRIPT_VERBS['ground-status'].flags, switches: SCRIPT_VERBS['ground-status'].switches },
  'ground-ask': { values: SCRIPT_VERBS['ground-ask'].flags, switches: SCRIPT_VERBS['ground-ask'].switches },
  'ground-diff': { values: SCRIPT_VERBS['ground-diff'].flags, switches: SCRIPT_VERBS['ground-diff'].switches },
  'ground-reseal': { values: SCRIPT_VERBS['ground-reseal'].flags, switches: SCRIPT_VERBS['ground-reseal'].switches },
  capture: { values: SCRIPT_VERBS.capture.flags, switches: SCRIPT_VERBS.capture.switches },
  shell: { values: SCRIPT_VERBS.shell.flags, switches: SCRIPT_VERBS.shell.switches },
};
const GROUND_VERBS = ['ground-clear', 'ground-frame', 'ground-seal', 'ground-add', 'ground-status', 'ground-ask', 'ground-diff', 'ground-reseal'];

/** The start marker `ground-clear` writes and a successful `ground-seal` removes. */
const BUILD_MARKER = '.build-started';
/** The pack's own ignore file: the build's scratch (the marker, the seal's input) is never committed. */
const PACK_IGNORE = '.gitignore';
const PACK_IGNORED = [BUILD_MARKER, '.sources.json', '.sources/'];
/** The folder of the drawing agents' input files, one `<group>.json` each (`SOURCES_PART`). */
const SOURCES_PARTS = '.sources';
/** The check's scratch: the diffs `ground-diff` takes, what it took them against, and each checking agent's answers. */
const DIFFS_DIR = '.diffs';
const DIFF_CHECK = '.diff-check.json';
const CHECKS_DIR = '.checks';
const CHECK_IGNORED = [`${DIFFS_DIR}/`, DIFF_CHECK, `${CHECKS_DIR}/`];
/** The input of `ground-add`, which a refused add leaves behind. */
const REFERENCE_INPUT = '.reference.json';
/** Where the pack keeps its reference pages. */
const referencePage = (pack, slug) => path.join(pack, 'reference', `${slug}.html`);

class UsageError extends Error {}

/** The input file is not what `finish` can read: a link, not a file, not the declared shape. */
class MalformedInput extends Refusal {
  constructor(message) {
    super('turn-file-malformed', `${message}. Nothing was written and the input file is kept; correct it and run finish again.`);
  }
}

/** An html sketch's drawing is not what `finish` can read: its group files, markup files or stylesheet. */
class MalformedDrawing extends Refusal {
  constructor(message) {
    super('turn-file-malformed', `${message}. Nothing was written and the input files are kept; correct it and run finish again.`);
  }
}

function parseArgs(argv) {
  const [verb, ...rest] = argv;
  const spec = VERBS[verb];
  if (!spec) throw new UsageError(verb === undefined ? 'no verb given' : `unknown verb "${verb}"`);
  const flags = {};
  for (let at = 0; at < rest.length; at += 1) {
    const arg = rest[at];
    if (!arg.startsWith('--')) throw new UsageError(`unexpected argument "${arg}"`);
    const eq = arg.indexOf('=');
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    if (Object.hasOwn(flags, name)) throw new UsageError(`the flag --${name} was given more than once`);
    if (spec.switches.includes(name)) {
      if (eq >= 0) throw new UsageError(`the flag --${name} takes no value`);
      flags[name] = true;
      continue;
    }
    if (!spec.values.includes(name)) throw new UsageError(`unknown flag --${name} for ${verb}`);
    const value = eq >= 0 ? arg.slice(eq + 1) : rest[at + 1];
    if (eq < 0) at += 1;
    if (value === undefined || value === '' || (eq < 0 && value.startsWith('--'))) {
      throw new UsageError(`the flag --${name} needs a value`);
    }
    flags[name] = value;
  }
  const needed = GROUND_VERBS.includes(verb) ? 'pack' : 'task-path';
  if (flags[needed] === undefined) throw new UsageError(`${verb} needs --${needed}`);
  return { verb, flags };
}

/** A path relative to the task path that stays inside it, `/`-separated. */
function relativeInside(value, flag) {
  const rel = value.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
  if (rel === '' || path.isAbsolute(value) || /^[A-Za-z]:/.test(rel) || rel.split('/').includes('..')) {
    throw new UsageError(`--${flag} must be a path relative to the task path that stays inside it, and was ${value}`);
  }
  return rel;
}

/** One file, written whole through a temp beside it. */
function put(target, text) {
  const dir = path.dirname(target);
  commit({ target, text, tmp: path.join(dir, `.${path.basename(target)}.tmp`), codes: { unwritable: 'folder-unwritable', tempExists: 'folder-unwritable' } });
}

const json = value => `${JSON.stringify(value, null, 2)}\n`;

function unlinkIfPresent(file) {
  try {
    fs.unlinkSync(file);
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Refusal('folder-unwritable', `${file} could not be removed: ${err.message}`);
  }
}

// ---------------------------------------------------------------- begin

/** Whether a folder holds a run's state. */
const holdsRun = dir => fs.statSync(path.join(dir, 'orchestrator-state.yml'), { throwIfNoEntry: false })?.isFile() ?? false;

/** Whether `taskPath` is a `mockup-studio` run's record folder: `.maister/tasks/mockup-studio/<name>`, holding a run's state. */
function recordFolder(taskPath) {
  const resolved = path.resolve(taskPath);
  const parts = resolved.split(path.sep);
  return runPlace(resolved).shape === 'task' && parts[parts.lastIndexOf('.maister') + 2] === WORKFLOW_NAME && holdsRun(resolved);
}

/**
 * A turn on a record folder is some run's: its step names that run's
 * `turn-result.json` in `--record`. Without one the folder's record and
 * dashboard would be left describing the earlier versions, so the turn is
 * refused before a version is allocated.
 */
function refuseUnrecorded(flags) {
  if (flags.record !== undefined && !path.isAbsolute(flags.record)) {
    throw new UsageError(`--record must be an absolute path, and was ${flags.record}`);
  }
  if (!recordFolder(flags['task-path'])) return;
  if (flags.record !== undefined && holdsRun(path.dirname(flags.record))) return;
  const folder = projectRelative(flags['task-path']);
  throw new Refusal('turn-unrecorded',
    `${folder} is a mockup-studio record folder, and this call names no run that records the turn (--record), so the folder's record and dashboard would go on describing the earlier versions. Nothing was written. A turn typed for this folder is a run of its own: start it through the workflow engine, as ${commandPrefix()}mockup-studio --turn "<note>" --task=${folder} does, with task_path set to this folder; that run's step calls begin with --record.`);
}

async function begin(flags) {
  const subdir = relativeInside(flags.subdir ?? DEFAULT_SUBDIR, 'subdir');
  refuseUnrecorded(flags);
  const where = layout(flags['task-path'], subdir);
  const index = readIndex(where.index);

  if (flags.against !== undefined && !(isVersion(flags.against) && published(index, flags.against))) {
    throw new Refusal('against-unknown',
      `${flags.against} is not a published version of ${where.root} (versions/index.json lists ${index.versions.map(each => each.version).join(', ') || 'none'}). Nothing was written; begin again with one of those, or without --against to build on the latest.`);
  }
  const against = flags.against ?? buildableLatest(index);
  const manifest = against === null ? null : readManifest(where.dir(against));
  const screens = manifest === null ? [] : manifest.screens.map(({ slug, title, existing, base, phone, notes }) => ({
    slug, title, ...(existing ? { existing } : {}), ...(base ? { base } : {}), ...(phone ? { phone } : {}), ...(notes ? { notes } : {}),
  }));
  const names = flags.existing === undefined ? [] : namesOf(flags.existing);
  const started = startingReferences(flags.pack, names, screens);
  const againstScope = manifest?.format === 'scope' ? path.join(where.dir(against), 'scope.md') : null;
  const version = nextVersion(where.versions, index);
  const versionDir = where.dir(version);
  const seed = manifest?.format === 'html' ? stylesheetSeed(where.dir(against), manifest) : null;

  try {
    fs.mkdirSync(where.versions, { recursive: true });
  } catch (err) {
    throw new Refusal('folder-unwritable', `${where.versions} could not be created: ${err.message}. Nothing was written; make the folder writable and begin again.`);
  }
  try {
    fs.mkdirSync(versionDir);
  } catch (err) {
    if (err.code === 'EEXIST') {
      throw new Refusal('version-exists',
        `${versionDir} already exists, so another turn took ${version} first. Nothing was written; run begin again for the next free version.`);
    }
    throw new Refusal('folder-unwritable', `${versionDir} could not be created: ${err.message}. Nothing was written; make the folder writable and begin again.`);
  }
  const stylesheet = path.join(versionDir, STYLESHEET);
  const drawDir = path.join(versionDir, DRAW_DIR);
  try {
    fs.mkdirSync(drawDir);
    if (seed !== null) put(stylesheet, seed.bytes);
  } catch (err) {
    const reason = err instanceof Refusal ? err.message.replace(/^[a-z-]+: /, '') : `${drawDir} could not be created: ${err.message}`;
    throw new Refusal('folder-unwritable',
      `${reason}. The version folder ${versionDir} was created and is left as a gap, never reused; make the folder writable and begin again.`);
  }
  return {
    ok: true, version, version_dir: versionDir, against, against_scope: againstScope, against_fidelity: manifest?.fidelity ?? null,
    first: index.versions.length === 0, screens,
    reuse: carriedReuse(manifest), references: started.references, unreferenced: started.unreferenced, shell_browser: await shellBrowser(),
    stylesheet, draw_dir: drawDir, stylesheet_seed: seed?.source ?? null,
  };
}

/** The names a comma-separated flag holds, trimmed, the empty ones dropped. */
const namesOf = value => value.split(',').map(name => name.trim()).filter(name => name !== '');

/**
 * The references a turn starts from: those of the pack the named existing
 * screens match, and those `against`'s screens were built from. A pack that is
 * not given, missing or unreadable has none, and every name is unreferenced;
 * `begin` never refuses over it.
 */
function startingReferences(packFlag, names, screens) {
  let document = null;
  const pack = packFlag === undefined ? null : path.resolve(packFlag);
  try {
    document = pack === null ? null : readGrounding(pack);
  } catch (err) {
    if (!(err instanceof Refusal)) throw err;
  }
  if (document === null) return { references: [], unreferenced: names };
  const { matched, unmatched } = matchReferences(document, names);
  const bases = screens.map(screen => screen.base).filter(Boolean);
  const references = referencesOf(document)
    .map(each => ({
      slug: each.slug,
      title: each.title,
      file: referencePage(pack, each.slug),
      for: matched.filter(match => match.reference === each.slug).map(match => match.name),
    }))
    .filter(each => each.for.length > 0 || bases.includes(each.slug));
  return { references, unreferenced: unmatched };
}

// ---------------------------------------------------------------- finish

/** One input file of the version folder, read by the input-file rule and checked against its shape. */
function readInput(versionDir, name, shape) {
  const expected = path.join(versionDir, name);
  try {
    fs.lstatSync(expected);
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Refusal('turn-file-missing',
        `${expected} does not exist. Nothing was written; write the turn's input file there and run finish again.`);
    }
    throw new MalformedInput(`${expected} could not be read (${err.message})`);
  }
  const file = anchoredFile({ given: expected, expected, noun: `the input file ${name}`, beside: 'in the version folder', Usage: MalformedInput });
  const text = readFileText(file, `the input file ${name}`, MalformedInput);
  let document;
  try {
    document = JSON.parse(text);
  } catch (err) {
    throw new MalformedInput(`${expected} is not JSON (${err.message})`);
  }
  const found = departures(document, { type: 'object', keys: shape }, name);
  if (found.length) throw new MalformedInput(`${expected} does not have the declared shape: ${found.slice(0, 5).join('; ')}`);
  return { document, file };
}

/** Everything a publish writes, worked out before anything is written. */
function plan(flags, where, subdir, index, version) {
  const versionDir = where.dir(version);
  const turnInput = readInput(versionDir, '.turn.json', TURN_FILE);
  const turnFile = turnInput.document;
  const inputs = [turnInput.file];
  const { format, fidelity } = turnFile;

  // A written scope is always a sketch: a prototype asked for with it is
  // recorded as one, and the skill says so in a note.
  if (fidelity === 'prototype' && format === 'ascii') {
    throw new MalformedInput(`${turnInput.file} asks for prototype fidelity in the ${format} format; a prototype is html`);
  }
  const against = turnFile.against === undefined ? buildableLatest(index) : turnFile.against;
  if (against !== null && !published(index, against)) {
    throw new MalformedInput(`${turnInput.file} builds on ${against}, which is not a published version of this folder`);
  }
  const clickable = clickableOf(turnFile, turnInput.file, where);
  const htmlSketch = format === 'html' && fidelity === 'sketch';
  if (Object.hasOwn(turnFile, 'groups') && !htmlSketch) {
    throw new MalformedInput(`${turnInput.file} lists groups, which only an html sketch takes, and this turn is ${format === 'scope' ? 'a written scope' : `${format} at ${fidelity} fidelity`}; leave groups out`);
  }
  if (format === 'scope') return planScope(flags, where, subdir, version, turnInput, against);

  let sent;
  let drawing = null;
  let live = false;
  if (fidelity === 'prototype') {
    const frames = readInput(versionDir, '.frames.json', FRAMES_FILE);
    inputs.push(frames.file);
    sent = frames.document.screens.map(scene => ({ ...scene, live: `prototype.html#${scene.slug}` }));
    live = true;
  } else if (htmlSketch) {
    if (Object.hasOwn(turnFile, 'screens')) {
      throw new MalformedInput(`${turnInput.file} holds a screens list, and an html sketch's screens go in group files under .draw/: list the groups in groups, each group's screens in .draw/<group>.json and each screen's markup in .draw/<slug>.html`);
    }
    if (!Array.isArray(turnFile.groups)) {
      throw new MalformedInput(`${turnInput.file} has no groups list, which an html sketch needs: the drawing groups in order, an empty list when the turn only drops screens`);
    }
    drawing = readDrawing(versionDir, turnFile.groups, turnInput.file);
    inputs.push(...drawing.read);
    sent = drawing.entries;
  } else {
    if (!Array.isArray(turnFile.screens)) throw new MalformedInput(`${turnInput.file} has no screens list, which ${fidelity} fidelity needs`);
    sent = turnFile.screens;
  }
  if (format === 'ascii' && !fs.existsSync(path.join(versionDir, 'ascii-mockups.md'))) {
    throw new Refusal('turn-file-missing',
      `${path.join(versionDir, 'ascii-mockups.md')} does not exist, and an ascii version is that document. Nothing was written; write it and run finish again.`);
  }

  const previous = against === null ? { manifest: null, screens: [] } : readScreens(where.dir(against), format);
  const drop = (turnFile.drop ?? []).map((slug, at) => assertSlug(slug, `drop[${at}]`));
  (turnFile.scope ?? []).forEach((slug, at) => assertSlug(slug, `scope[${at}]`));

  const sameFormat = previous.manifest?.format === format;
  const resolved = sameFormat
    ? previous.screens.filter(screen => !drop.includes(screen.slug)).map(screen => ({ ...screen, carried: true, changed: false }))
    : [];
  const slugs = resolveSlugs(sent, previous.screens, resolved.map(screen => screen.slug));
  const before = new Map(previous.screens.map(screen => [screen.slug, screen]));
  // A sent screen is named by its group and slug in an html sketch, where
  // screens[n] would point into the flattened list of group entries.
  const labels = sent.map((screen, at) => (drawing ? `the screen "${slugs[at]}" of group "${screen.group}"` : `screens[${at}] ("${slugs[at]}")`));

  // 1. The resolved set: each sent screen replacing the carried one of its slug, or added.
  const fromOf = new Map();
  const replaceOf = new Map();
  const sentScreens = sent.map((screen, at) => {
    const { group, from, replace, ...own } = screen;
    if (from !== undefined) fromOf.set(slugs[at], from);
    if (replace !== undefined) replaceOf.set(slugs[at], replace);
    const next = { ...own, slug: slugs[at], carried: false };
    const existing = resolved.findIndex(each => each.slug === next.slug);
    if (existing === -1) resolved.push(next);
    else resolved[existing] = next;
    return next;
  });

  if (resolved.length === 0) {
    throw new Refusal('screens-empty',
      `${version} would hold no screens once ${against ?? 'nothing'} is carried over, drop is applied and the sent screens are added. Nothing was written and the input file is kept; send at least one screen, or drop fewer, and run finish again.`);
  }
  // A scene names no reference and no phone version, so a screen exported from
  // a prototype keeps the ones it had in the version built on: its phone
  // screen, carried, stays linked to it and pictured at a phone's width. A
  // clickable version's screen also keeps its notes line, which a scene has none of.
  if (live) {
    for (const screen of sentScreens) {
      const prior = before.get(screen.slug);
      keepLinks(screen, prior, resolved);
      if (clickable && prior?.notes) screen.notes = prior.notes;
    }
  }

  // 2. Every phone held to a screen the version has.
  phoneScreens(version, sent, slugs, resolved, labels);
  const phones = new Set(resolved.map(screen => screen.phone).filter(Boolean));

  // 3-4. An html sketch's derived screens take their markup, and each sent
  // screen's styles are the rules of the version stylesheet it can use.
  if (drawing) {
    resolveFrom(version, sentScreens, labels, fromOf, replaceOf, resolved);
    for (const screen of sentScreens) {
      screen.css = filterStyles(drawing.stylesheet, markupNames(screen.html, { phone: phones.has(screen.slug) }));
    }
    // A carried screen keeps its markup and takes the version stylesheet too:
    // a change to the shared style reaches it with nothing sent, and it is
    // restyled — never changed — when the rules it can use differ.
    for (const screen of resolved.filter(each => each.carried)) {
      const { css, restyled } = restyle(screen.css ?? '', drawing.stylesheet, markupNames(screen.html, { phone: phones.has(screen.slug) }));
      Object.assign(screen, { css, restyled });
    }
  }

  // 5. Changed: new, or its title, markup or styles differ from the screen it replaces.
  // A clickable version's screens are rendered by its working page, which
  // brings markup and styles of its own: there a screen is changed only when
  // its title or its content (`screenContent`) differs, and one whose markup
  // or styles alone differ is restyled, since the direction it makes
  // clickable is the one the person was shown.
  for (const screen of sentScreens) {
    const prior = before.get(screen.slug);
    const html = screen.html ?? '';
    const redrawn = format === 'ascii'
      || !prior
      || prior.title !== screen.title
      || (clickable ? screenContent(prior.html) !== screenContent(html) : prior.html !== html);
    const restyled = !redrawn && (prior.html !== html || prior.css !== (screen.css ?? ''));
    screen.changed = redrawn || (restyled && !clickable);
    if (restyled && clickable) screen.restyled = true;
  }

  // 6. The references kept, the areas and the warnings.
  const pack = packOf(flags);
  const kept = baseCopies(pack, where, against, turnInput.file, sent, resolved, labels);
  // A changed screen drawn on a reference page that is stale says so: the
  // turn draws on the pack as it is, and --ground checks or redraws it.
  const staleBases = staleReferences(pack, flags);
  for (const screen of resolved) {
    if (screen.changed && screen.base && staleBases.has(screen.base)) screen.base_stale = true;
    else delete screen.base_stale;
  }
  const grouped = clickable && turnFile.areas === undefined
    ? linkedAreas(previous.manifest, resolved)
    : areasOf(turnFile, turnInput.file, version, resolved, previous.manifest);

  // A screen that changes an existing screen and names no reference was not
  // drawn from the current screen. The version says so whatever the turn
  // wrote, and the turn is warned of the ones it sent while it did not say so.
  const said = turnFile.degraded ?? [];
  const unbased = resolved.filter(screen => screen.existing && !screen.base);
  const degraded = unbased.length && !said.includes(REFERENCE_MISSING) ? [...said, REFERENCE_MISSING] : said;
  const unwarned = said.includes(REFERENCE_MISSING) ? [] : unbased.filter(screen => !screen.carried).map(screen => screen.slug);
  const unnamed = unnamedExisting(pack, resolved);
  const warnings = [
    ...(unwarned.length ? [{ code: 'base-missing', screens: unwarned }] : []),
    ...(unnamed.length ? [{ code: 'existing-missing', screens: unnamed.map(each => each.screen), references: unnamed }] : []),
    ...(drawing ? drawingWarnings(drawing, where, against, previous.manifest, resolved, phones) : []),
  ];

  const created = stamp();
  const manifest = {
    version,
    created,
    note: turnFile.note,
    parent: against,
    format,
    fidelity,
    ...(fs.existsSync(path.join(versionDir, 'prototype.html')) ? { prototype: 'prototype.html' } : {}),
    screens: resolved.map(screen => ({
      slug: screen.slug,
      title: screen.title,
      changed: screen.changed,
      ...(screen.restyled ? { restyled: true } : {}),
      ...(screen.live ? { live: screen.live } : {}),
      ...(screen.behaviour?.length ? { behaviour: screen.behaviour } : {}),
      ...(screen.existing ? { existing: screen.existing } : {}),
      ...(screen.base ? { base: screen.base } : {}),
      ...(screen.base_stale ? { base_stale: true } : {}),
      ...(screen.phone ? { phone: screen.phone } : {}),
      ...(format === 'html' ? pictured(screen.slug, phones) : {}),
      ...((!screen.live || clickable) && foldNotes(screen.notes) ? { notes: foldNotes(screen.notes) } : {}),
    })),
    grounding_digest: turnFile.grounding.digest,
    grounding_stale: turnFile.grounding.stale,
    ...(degraded.length ? { degraded } : {}),
    ...grouped,
    ...reuseOf(turnFile, previous.manifest),
    ...(clickable ? { clickable } : {}),
  };

  const { result, values } = outcome(flags, subdir, { ...turnFile, degraded }, {
    version,
    against,
    screens: resolved.map(screen => screen.slug),
    changed: resolved.filter(screen => screen.changed).map(screen => screen.slug),
    restyled: resolved.filter(screen => screen.restyled).map(screen => screen.slug),
    format,
    fidelity,
    gallery: format === 'html' ? `${subdir}/versions/${version}/index.html` : null,
  });
  return {
    versionDir, inputs, resolved, manifest, result, values, created, kept, warnings,
    ...(drawing ? { stylesheet: drawing.stylesheet, drawDir: drawing.dir } : {}),
  };
}

const REFERENCE_MISSING = 'reference-missing';

/**
 * A screen of an html version's bare page and its one picture: at the phone
 * width when another screen of the version names it as `phone`, else at the
 * desktop width. Whether the picture exists is never said here.
 */
function pictured(slug, phones) {
  const width = phones.has(slug) ? CAPTURE.phone_width : CAPTURE.desktop_width;
  return { page: `${slug}.html`, captures: [{ width, file: `captures/${slug}-${width}.png` }] };
}

/** A notes line folded to one: runs of whitespace, line breaks included, to one space, the ends trimmed; '' when nothing is left. */
const foldNotes = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** The reuse hints a version built on `manifest` carries when its turn sends none. */
const carriedReuse = manifest => (Array.isArray(manifest?.reuse) ? manifest.reuse.filter(each => typeof each === 'string') : []);

/**
 * The version's reuse hints, as manifest keys: the list the turn file sends,
 * else the one of the version built on, whatever its format. An empty list
 * writes no key.
 */
function reuseOf(turnFile, parentManifest) {
  const list = Object.hasOwn(turnFile, 'reuse') ? turnFile.reuse : carriedReuse(parentManifest);
  return list.length ? { reuse: list } : {};
}

/**
 * The link `clickable` in the turn file names, as `{version, area, option}`,
 * or null when the turn file has none. It is `<area id>/<option id>`, and the
 * turn must be an html prototype naming `against`, whose manifest `areas`
 * hold that option; anything else is refused `turn-file-malformed`, naming
 * the fix.
 */
function clickableOf(turnFile, file, where) {
  if (turnFile.clickable === undefined) return null;
  const named = turnFile.clickable;
  if (turnFile.fidelity !== 'prototype' || turnFile.format !== 'html') {
    throw new MalformedInput(`${file} names clickable ${JSON.stringify(named)} on a turn at ${turnFile.format === 'html' ? `${turnFile.fidelity} fidelity` : `the ${turnFile.format} format`}, and a clickable version is an html prototype: set fidelity to prototype with the html format, or leave clickable out`);
  }
  if (typeof turnFile.against !== 'string') {
    throw new MalformedInput(`${file} names clickable ${JSON.stringify(named)} with no against, and a clickable version links to an option of the version it builds on: set against to the version that draws that option`);
  }
  const parts = named.split('/');
  if (parts.length !== 2 || !isSlug(parts[0]) || !isSlug(parts[1])) {
    throw new MalformedInput(`${file} names clickable ${JSON.stringify(named)}, which is not <area id>/<option id>: write the area's id and the option's id joined by one slash`);
  }
  const [area, option] = parts;
  let areas = [];
  try {
    areas = readManifest(where.dir(turnFile.against)).areas ?? [];
  } catch {
    areas = [];
  }
  const held = (Array.isArray(areas) ? areas : []).filter(each => each && Array.isArray(each.options))
    .flatMap(each => each.options.filter(choice => choice && typeof choice.id === 'string').map(choice => `${each.id}/${choice.id}`));
  if (!held.includes(named)) {
    throw new MalformedInput(`${file} names clickable "${named}", which is no option of ${turnFile.against}'s areas (it holds ${held.join(', ') || 'no area'}): name one of those, or build on the version that draws it`);
  }
  return { version: turnFile.against, area, option };
}

/**
 * Gives an exported screen the `existing`, `base` and `phone` of `prior`, the
 * same screen in the version built on, each only when the screen names none;
 * a phone screen this version no longer holds is left out.
 */
function keepLinks(screen, prior, resolved) {
  if (prior === undefined) return;
  if (screen.existing === undefined && prior.existing) {
    screen.existing = prior.existing;
    if (prior.base) Object.assign(screen, { base: prior.base, baseKept: true });
  }
  if (screen.phone === undefined && prior.phone && resolved.some(each => each.slug === prior.phone)) screen.phone = prior.phone;
}

/**
 * The areas of a clickable version whose turn sent none, as manifest keys: the
 * ones of the version it links to, each option with the screens this version
 * holds. It carries every direction's screens, so its gallery groups them as
 * the version beside it does.
 */
function linkedAreas(manifest, resolved) {
  const held = new Set(resolved.map(screen => screen.slug));
  const areas = (manifest?.areas ?? []).map(area => ({
    ...area,
    options: area.options.map(option => ({ ...option, screens: option.screens.filter(slug => held.has(slug)) })).filter(option => option.screens.length),
  })).filter(area => area.options.length);
  return areas.length ? { areas } : {};
}

/**
 * The decision areas the turn sent, as manifest keys, held to the version:
 * each area and option id a slug, an area id once and an option id once in its
 * area, and each screen one the resolved version holds, not a phone version
 * (a slug another screen names as `phone`), and named once across the list.
 * Any other is refused `turn-file-malformed`. An option with no screen, and an
 * area left with no option, are left out; a list that ends empty, or none
 * sent, writes no key. Areas are never carried from the version built on,
 * but for a clickable version's (`linkedAreas`). An option sent with no `line`
 * takes the one `manifest`, the version built on, holds for the same option.
 */
function areasOf(turnFile, file, version, resolved, manifest) {
  if (turnFile.areas === undefined) return {};
  const lines = new Map((manifest?.areas ?? []).flatMap(area => (area.options ?? []).map(option => [`${area.id}/${option.id}`, option.line])));
  const held = resolved.map(screen => screen.slug);
  const phoneOf = new Map(resolved.filter(screen => screen.phone).map(screen => [screen.phone, screen.slug]));
  const notSlug = (where, id) => new MalformedInput(`${file} gives ${where} the id ${JSON.stringify(id)}, which is not a slug (lowercase letters and digits joined by single hyphens)`);
  const areaIds = new Set();
  const listed = new Map();
  const kept = [];
  turnFile.areas.forEach((area, a) => {
    const at = `areas[${a}]`;
    if (!isSlug(area.id)) throw notSlug(at, area.id);
    if (areaIds.has(area.id)) throw new MalformedInput(`${file} names the area id "${area.id}" twice (again at ${at})`);
    areaIds.add(area.id);
    const optionIds = new Set();
    const options = [];
    area.options.forEach((option, o) => {
      const where = `${at}.options[${o}]`;
      if (!isSlug(option.id)) throw notSlug(where, option.id);
      if (optionIds.has(option.id)) throw new MalformedInput(`${file} names the option id "${option.id}" twice in the area "${area.id}" (again at ${where})`);
      optionIds.add(option.id);
      option.screens.forEach((slug, s) => {
        const under = `${where}.screens[${s}]`;
        if (!held.includes(slug)) {
          throw new MalformedInput(`${file} lists the screen ${JSON.stringify(slug)} at ${under}, which ${version} does not hold (it holds ${held.join(', ') || 'no screen'})`);
        }
        if (phoneOf.has(slug)) {
          throw new MalformedInput(`${file} lists the screen "${slug}" at ${under}, which is the phone version of "${phoneOf.get(slug)}": an option lists its desktop screens, and a phone version goes with its screen`);
        }
        if (listed.has(slug)) throw new MalformedInput(`${file} lists the screen "${slug}" twice, at ${listed.get(slug)} and at ${under}`);
        listed.set(slug, under);
      });
      const line = foldNotes(option.line) || foldNotes(lines.get(`${area.id}/${option.id}`));
      if (option.screens.length) options.push({ id: option.id, title: option.title, ...(line ? { line } : {}), screens: [...option.screens] });
    });
    if (options.length) kept.push({ id: area.id, title: area.title, options });
  });
  return kept.length ? { areas: kept } : {};
}

/**
 * The pack `--pack` names, as `{dir, document}`: `document` its grounding
 * record, or null when it is missing or cannot be read, which no caller
 * refuses over. Null without the flag.
 */
function packOf(flags) {
  if (flags.pack === undefined) return null;
  const dir = path.resolve(flags.pack);
  try {
    return { dir, document: readGrounding(dir) };
  } catch (err) {
    if (!(err instanceof Refusal)) throw err;
    return { dir, document: null };
  }
}

/**
 * The slugs of the references the pack holds stale against the project at
 * `--root` (default the working directory): none without a pack, or with one
 * that cannot be read.
 */
function staleReferences(pack, flags) {
  if (!pack?.document) return new Set();
  const root = path.resolve(flags.root ?? process.cwd());
  return new Set(referenceStates(pack.document, compare(root, pack.document)).filter(each => each.stale).map(each => each.slug));
}

/**
 * The sent screens that name no existing screen while the pack pictures one
 * under their name, as `[{screen, reference}]`: the title, then the slug, is
 * matched as `begin` matches a named screen, by its fold alone. A carried
 * screen was settled by the turn that sent it, and a pack that is not given
 * or cannot be read matches nothing.
 */
function unnamedExisting(pack, resolved) {
  if (!pack?.document) return [];
  return resolved.filter(screen => !screen.carried && !screen.existing).flatMap(screen => {
    const [match] = matchReferences(pack.document, [screen.title, screen.slug]).matched;
    return match ? [{ screen: screen.slug, reference: match.reference }] : [];
  });
}

/**
 * Holds every `phone` to a screen the version has. A sent screen that names a
 * slug the resolved version does not hold, or its own, is refused
 * `phone-unknown`. A carried screen whose phone screen this turn dropped loses
 * the key instead: the turn removed that screen on purpose, and could only
 * clear the key by sending the carried screen again.
 */
function phoneScreens(version, sent, slugs, resolved, labels) {
  const held = new Set(resolved.map(screen => screen.slug));
  const kept = 'Nothing was written and the input file is kept;';
  sent.forEach((screen, at) => {
    if (screen.phone === undefined) return;
    const phone = assertSlug(screen.phone, `the phone of ${labels[at]}`);
    if (phone === slugs[at]) {
      throw new Refusal('phone-unknown',
        `${labels[at]} names itself as its phone screen. ${kept} name the sibling screen drawn at ${PHONE_WIDTH} wide, or leave phone out, and run finish again.`);
    }
    if (!held.has(phone)) {
      throw new Refusal('phone-unknown',
        `${labels[at]} names the phone screen "${phone}", which ${version} does not hold (it holds ${[...held].join(', ')}). ${kept} send that screen in the same turn, name a screen the version holds, or leave phone out, and run finish again.`);
    }
  });
  for (const screen of resolved) if (screen.carried && screen.phone && !held.has(screen.phone)) delete screen.phone;
}

/**
 * The reference pages the version keeps, as `[{base, name, from}]`: one per
 * reference a screen names as its `base`, `from` the file it is copied from
 * and `name` the existing screen it pictures. A sent screen's reference is
 * taken from the pack, where it must be recorded with its page; a carried
 * screen's, and one an exported screen keeps (`keepLinks`), from `against`'s own copy, which a version drawn before copies
 * were kept does not have. With no `--pack` nothing is checked, and a sent
 * screen's reference is not copied.
 */
function baseCopies(pack, where, against, turnFile, sent, resolved, labels) {
  sent.forEach((screen, at) => {
    if (screen.base !== undefined && !isSlug(screen.base)) {
      throw new MalformedInput(`${turnFile} gives ${labels[at]} the base ${JSON.stringify(screen.base)}, which is not a reference's slug`);
    }
  });
  if (pack !== null && sent.some(screen => screen.base !== undefined)) {
    const recorded = referencesOf(pack.document).map(each => each.slug).filter(slug => fs.statSync(referencePage(pack.dir, slug), { throwIfNoEntry: false })?.isFile());
    sent.forEach((screen, at) => {
      if (screen.base !== undefined && !recorded.includes(screen.base)) {
        throw new MalformedInput(`${turnFile} gives ${labels[at]} the base "${screen.base}", which is not a reference ${pack.dir} records with its page (it records ${recorded.join(', ') || 'none'}); name one of those, or leave base out and record the screen as drawn without its current reference`);
      }
    });
  }
  const kept = [];
  for (const screen of resolved) {
    if (!screen.base || kept.some(each => each.base === screen.base)) continue;
    const from = screen.carried || screen.baseKept
      ? (against === null ? null : path.join(where.dir(against), 'base', `${screen.base}.html`))
      : (pack === null ? null : referencePage(pack.dir, screen.base));
    if (from !== null && fs.statSync(from, { throwIfNoEntry: false })?.isFile()) kept.push({ base: screen.base, name: screen.existing ?? screen.base, from });
  }
  return kept;
}

/**
 * Takes each derived screen's markup from the screen its `from` names, one
 * level only: a screen of the resolved version other than itself, and not a
 * sent screen taken from another. It takes that screen's `existing` and `base`
 * too, unless it gives its own. Any other `from` is refused `from-unknown`.
 * Its `replace` list then applies in order to that markup, each region element
 * replaced or, for empty html, removed; a region the markup does not carry
 * once, or cannot close, is refused `region-unknown`.
 */
function resolveFrom(version, sentScreens, labels, fromOf, replaceOf, resolved) {
  const bySlug = new Map(resolved.map(screen => [screen.slug, screen]));
  const kept = 'Nothing was written and the input files are kept;';
  sentScreens.forEach((screen, at) => {
    if (!fromOf.has(screen.slug)) return;
    const from = fromOf.get(screen.slug);
    const named = `${labels[at]} takes its markup from ${JSON.stringify(from)}`;
    if (from === screen.slug) {
      throw new Refusal('from-unknown',
        `${named}, which is the screen itself. ${kept} name the screen it is taken from (a phone screen's desktop screen), or draw it whole in .draw/${screen.slug}.html and leave from out, and run finish again.`);
    }
    const target = isSlug(from) ? bySlug.get(from) : undefined;
    if (target === undefined) {
      throw new Refusal('from-unknown',
        `${named}, which ${version} does not hold (it holds ${[...bySlug.keys()].join(', ')}). ${kept} name a screen the version holds, or draw it whole in .draw/${screen.slug}.html and leave from out, and run finish again.`);
    }
    if (fromOf.has(target.slug) && !target.carried) {
      throw new Refusal('from-unknown',
        `${named}, which is itself taken from "${fromOf.get(target.slug)}": a screen is taken from one drawn whole, one level only. ${kept} name "${fromOf.get(target.slug)}" instead, or draw "${from}" whole, and run finish again.`);
    }
    screen.html = target.html ?? '';
    for (const { region, html } of replaceOf.get(screen.slug) ?? []) {
      const done = replaceRegion(screen.html, region, html);
      if (done.problem !== undefined) {
        const why = {
          'not-found': `which ${JSON.stringify(from)} does not carry (no element has data-region="${region}")`,
          two: `which more than one element of ${JSON.stringify(from)} carries`,
          'not-closable': `whose element in ${JSON.stringify(from)} never closes`,
        }[done.problem];
        throw new Refusal('region-unknown',
          `${labels[at]} takes its markup from ${JSON.stringify(from)} and replaces the region ${JSON.stringify(region)}, ${why}. ${kept} mark exactly one closed element of ${JSON.stringify(from)} with data-region="${region}", or draw "${screen.slug}" whole, and run finish again.`);
      }
      screen.html = done.html;
    }
    if (screen.existing === undefined && target.existing) screen.existing = target.existing;
    if (screen.base === undefined && target.base) screen.base = target.base;
  });
}

/**
 * One drawing file's text: at its fixed name, read by the input-file rule and
 * decoded strictly as UTF-8. A refusal names the file once, as `noun` and
 * `shown`: a file in the drawing folder as `.draw/<name>`, the same on every
 * platform; the input-file rule's own refusals name it by its absolute path.
 */
function drawingText(expected, noun, shown = expected) {
  const label = `${noun} ${shown}`;
  const file = anchoredFile({ given: expected, expected, noun, beside: 'in its place in the version folder', Usage: MalformedDrawing });
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (err) {
    throw new MalformedDrawing(`${label} could not be read (${err.message})`);
  }
  const text = utf8(bytes);
  if (text === null) throw new MalformedDrawing(`${label} is not UTF-8 text`);
  return text;
}

/**
 * An html sketch's drawing, read in order: the group ids, the drawing folder
 * `.draw/`, each group's `<group>.json` and optional `<group>.css`, each
 * screen's `<slug>.html`, then the version stylesheet `style.css`. Every file
 * is at a fixed name made from a group id or a slug, each checked as a slug
 * before a path is built, never a link, and decoded strictly as UTF-8. Gives
 * `{dir, entries, style, additions, stylesheet, read, unread}`: the group
 * entries in group order, each with its `group` and the markup of one drawn
 * whole; `style.css` as written; each group's additions as `{group, css}`; the
 * stylesheet joined with the additions in group order; the files read,
 * which a publish consumes; and the names in `.draw/` left unread.
 */
function readDrawing(versionDir, groups, turnPath) {
  const kept = 'Nothing was written and the input files are kept;';
  const ids = new Set();
  groups.forEach((id, at) => {
    if (!isSlug(id)) {
      throw new MalformedDrawing(`${turnPath} gives groups[${at}] the id ${JSON.stringify(id)}, which is not a slug (lowercase letters and digits joined by single hyphens)`);
    }
    if (ids.has(id)) throw new MalformedDrawing(`${turnPath} lists the group "${id}" twice`);
    ids.add(id);
  });

  const dir = path.join(versionDir, DRAW_DIR);
  let names = [];
  let stat = null;
  try {
    stat = fs.lstatSync(dir);
  } catch (err) {
    if (err.code !== 'ENOENT') throw new MalformedDrawing(`the drawing folder ${dir} could not be read (${err.message})`);
  }
  if (stat !== null) {
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new MalformedDrawing(`the drawing folder ${dir} is ${stat.isSymbolicLink() ? 'a symbolic link' : 'not a folder'}; it is a folder of its own in the version folder`);
    }
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      throw new MalformedDrawing(`the drawing folder ${dir} could not be read (${err.message})`);
    }
    const odd = entries.filter(entry => !entry.isFile()).map(entry => `.draw/${entry.name}`);
    if (odd.length) {
      throw new MalformedDrawing(`the drawing folder of ${versionDir} holds ${odd.join(', ')}, which ${odd.length === 1 ? 'is' : 'are'} not a regular file; it holds files only, never a link or a folder`);
    }
    names = entries.map(entry => entry.name).sort();
  }
  const absent = groups.filter(id => !names.includes(`${id}.json`));
  if (absent.length) {
    throw new Refusal('group-missing',
      `${turnPath} lists the group${absent.length === 1 ? '' : 's'} ${absent.map(id => `"${id}"`).join(', ')}, and ${dir} holds no ${absent.map(id => `${id}.json`).join(', ')}. ${kept} write each group's screens to .draw/<group>.json, or take the group out of groups, and run finish again.`);
  }

  const read = [];
  const readOne = name => {
    const file = path.join(dir, name);
    const text = drawingText(file, 'the drawing file', `.draw/${name}`);
    read.push(file);
    return text;
  };
  const entries = [];
  const additions = [];
  const owner = new Map();
  for (const group of groups) {
    const name = `${group}.json`;
    let document;
    try {
      document = JSON.parse(readOne(name));
    } catch (err) {
      if (err instanceof Refusal) throw err;
      throw new MalformedDrawing(`the group file .draw/${name} is not JSON (${err.message})`);
    }
    const found = departures(document, { type: 'object', keys: GROUP_FILE }, `.draw/${name}`);
    if (found.length) throw new MalformedDrawing(`the group file does not have the declared shape: ${found.slice(0, 5).join('; ')}`);
    for (const entry of document.screens) {
      if (!isSlug(entry.slug)) {
        throw new Refusal('slug-invalid',
          `group "${group}" names the screen slug ${JSON.stringify(entry.slug)}, which is not a slug (lowercase letters and digits joined by single hyphens; index and prototype are files every version keeps). ${kept} correct the slug in .draw/${name} and run finish again.`);
      }
      if (owner.has(entry.slug)) {
        throw new MalformedDrawing(owner.get(entry.slug) === group
          ? `group "${group}" lists the screen "${entry.slug}" twice`
          : `the screen "${entry.slug}" is in group "${owner.get(entry.slug)}" and in group "${group}"; a screen is drawn by one group`);
      }
      owner.set(entry.slug, group);
      entries.push({ ...entry, group });
    }
    if (names.includes(`${group}.css`)) additions.push({ group, css: readOne(`${group}.css`) });
  }

  const unmarked = [];
  for (const entry of entries) {
    const name = `${entry.slug}.html`;
    if (entry.from !== undefined) {
      if (names.includes(name)) {
        throw new MalformedDrawing(`the screen "${entry.slug}" of group "${entry.group}" takes its markup from ${JSON.stringify(entry.from)}, and .draw/${name} is there too; a screen taken from another has no markup file: delete the file, or leave from out`);
      }
      for (const { region, html } of entry.replace ?? []) {
        const problem = isSlug(region) ? markupProblem(html) : `${JSON.stringify(region)} is not a slug (lowercase letters and digits joined by single hyphens)`;
        if (problem !== null) {
          throw new MalformedDrawing(`the replacement for the region ${JSON.stringify(region)} of the screen "${entry.slug}" of group "${entry.group}" cannot go into a page: ${problem}`);
        }
      }
      continue;
    }
    if (entry.replace !== undefined) {
      throw new MalformedDrawing(`the screen "${entry.slug}" of group "${entry.group}" gives replace and no from; replace applies to the markup of the screen from names`);
    }
    if (!names.includes(name)) {
      unmarked.push(entry);
      continue;
    }
    const html = readOne(name);
    const problem = markupProblem(html);
    if (problem !== null) {
      throw new MalformedDrawing(`.draw/${name}, the markup of the screen "${entry.slug}" of group "${entry.group}", cannot go into a page: ${problem}`);
    }
    entry.html = html;
  }
  if (unmarked.length) {
    throw new Refusal('turn-file-missing',
      `${unmarked.map(entry => `the screen "${entry.slug}" of group "${entry.group}"`).join(', ')} ${unmarked.length === 1 ? 'has' : 'have'} no markup file (${unmarked.map(entry => `.draw/${entry.slug}.html`).join(', ')} in ${versionDir}) and no from. ${kept} write each screen's markup there, or take it from another screen with from, and run finish again.`);
  }

  const sheet = path.join(versionDir, STYLESHEET);
  if (!fs.lstatSync(sheet, { throwIfNoEntry: false })) {
    throw new Refusal('turn-file-missing',
      `${sheet} does not exist, and an html sketch's screens are styled by it. ${kept} write the version stylesheet there (begin seeds it from the version built on) and run finish again.`);
  }
  const style = drawingText(sheet, 'the version stylesheet');
  return {
    dir,
    entries,
    style,
    additions,
    stylesheet: joinStyles([style, ...additions.map(each => each.css)]),
    read,
    unread: names.filter(name => !read.includes(path.join(dir, name))),
  };
}

/**
 * The warnings an html sketch's drawing gives, printed only: `draw-file-unread`
 * for each file under `.draw/` that was not read, `stylesheet-drift` for
 * each carried screen that uses a rule the new stylesheet added, changed or
 * removed against `against`'s, when `against` is an html version, and
 * `style-override` for each key of a group's additions that `style.css`
 * defines.
 */
function drawingWarnings(drawing, where, against, parentManifest, resolved, phones) {
  const warnings = [];
  if (parentManifest?.format === 'html') {
    const baseline = stylesheetSeed(where.dir(against), parentManifest)?.text ?? '';
    const drift = styleDrift(baseline, drawing.stylesheet);
    const reached = resolved.filter(screen => screen.carried).flatMap(screen => {
      const names = markupNames(screen.html, { phone: phones.has(screen.slug) });
      const keys = drift.filter(each => usesKey(each, names)).map(each => each.key);
      return keys.length ? [{ screen: screen.slug, selectors: keys }] : [];
    });
    if (reached.length) warnings.push({ code: 'stylesheet-drift', screens: reached.map(each => each.screen), selectors: reached });
  }
  const overrides = drawing.additions.flatMap(({ group, css }) => overrideKeys(drawing.style, css).map(selector => ({ group, selector })));
  if (overrides.length) warnings.push({ code: 'style-override', overrides });
  if (drawing.unread.length) warnings.push({ code: 'draw-file-unread', files: drawing.unread.map(name => `${DRAW_DIR}/${name}`) });
  return warnings;
}

/** The turn result and the run record's values, from what the version holds. */
function outcome(flags, subdir, turnFile, { version, against, screens, changed, restyled = [], format, fidelity, gallery }) {
  const degraded = turnFile.degraded ?? [];
  const notes = turnFile.notes ?? [];
  const result = {
    version,
    against,
    screens,
    changed,
    ...(restyled.length ? { restyled } : {}),
    notes,
    ...(degraded.length ? { degraded } : {}),
    format,
    fidelity,
    task_path: projectRelative(flags['task-path']),
    output_subdir: subdir,
    gallery,
  };
  const values = {
    version,
    against,
    screens: screens.join(','),
    changed: changed.join(','),
    degraded: degraded.length > 0,
    notes_count: String(notes.length),
    format,
    fidelity,
  };
  return { result, values };
}

/**
 * A written version's publish, worked out before anything is written: its
 * `scope.md` read and checked against `against`'s stripped scope when that is
 * a written version, else held to carry no mark. `screens`, `drop` and `scope`
 * in `.turn.json` are ignored, and the fidelity and grounding it records are
 * fixed: a written scope is a sketch and grounds on nothing.
 */
function planScope(flags, where, subdir, version, turnInput, against) {
  const versionDir = where.dir(version);
  const turnFile = turnInput.document;
  const expected = path.join(versionDir, 'scope.md');
  try {
    fs.lstatSync(expected);
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Refusal('turn-file-missing',
        `${expected} does not exist, and a written version is that document. Nothing was written and the input file is kept; write it and run finish again.`);
    }
    throw new MalformedInput(`${expected} could not be read (${err.message})`);
  }
  const file = anchoredFile({ given: expected, expected, noun: 'the written scope scope.md', beside: 'in the version folder', Usage: MalformedInput });
  const text = scopeText(file, reason => new MalformedInput(reason === null
    ? `${file} is not UTF-8 text`
    : `${file} could not be read (${reason})`));

  const parentManifest = against === null ? null : readManifest(where.dir(against));
  const parentFormat = parentManifest?.format ?? null;
  const earlier = parentFormat === 'scope' ? readScope(where.dir(against)) : null;
  // A written parent drawn by hand (no Node) has no rendered page; link its scope.md then.
  const parentPage = parentFormat === 'scope' && fs.existsSync(path.join(where.dir(against), 'index.html'));
  const scope = parseScope(text);
  const checked = checkScope(scope, earlier);

  const created = stamp();
  const degraded = turnFile.degraded ?? [];
  const manifest = {
    version,
    created,
    note: turnFile.note,
    parent: against,
    format: 'scope',
    fidelity: 'sketch',
    screens: [],
    sections: checked.sections,
    grounding_digest: null,
    grounding_stale: false,
    ...(degraded.length ? { degraded } : {}),
    ...areasOf(turnFile, turnInput.file, version, []),
    ...reuseOf(turnFile, parentManifest),
  };
  const { result, values } = outcome(flags, subdir, turnFile, {
    version,
    against,
    screens: [],
    changed: checked.changed,
    format: 'scope',
    fidelity: 'sketch',
    gallery: `${subdir}/versions/${version}/index.html`,
  });
  return {
    versionDir,
    inputs: [turnInput.file],
    resolved: [],
    manifest,
    result,
    values,
    created,
    scope: { parsed: scope, sections: checked.sections, parentFormat, parentPage, earlier: earlier !== null },
  };
}

/** The task path relative to the project root (the working directory), `/`-separated. */
function projectRelative(taskPath) {
  const real = file => {
    try {
      return fs.realpathSync(file);
    } catch {
      return path.resolve(file);
    }
  };
  const rel = path.relative(real(process.cwd()), real(taskPath));
  const inside = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  return (inside ? rel : rel === '' ? '.' : path.resolve(taskPath)).split(path.sep).join('/');
}

/**
 * The version folder's own files. Pages of slugs no longer in the version (a
 * preview before a fix renamed one) are removed, so the folder holds exactly
 * the version. No `.mockups.json` is written into it, for any format: the flat
 * one is written from the resolved screens when the version publishes.
 * Returns the page texts by slug, for the flat view.
 */
function writeVersion(work, { preview }) {
  const { versionDir, resolved, manifest } = work;
  const pages = new Map();
  if (manifest.format === 'scope') {
    put(path.join(versionDir, 'index.html'), renderScope({
      version: manifest.version,
      note: manifest.note,
      parent: manifest.parent,
      parentFormat: work.scope.parentFormat,
      parentPage: work.scope.parentPage,
      earlier: work.scope.earlier,
      scope: work.scope.parsed,
      sections: work.scope.sections,
      changed: work.result.changed,
    }));
    put(path.join(versionDir, 'manifest.json'), json(manifest));
    return pages;
  }
  if (manifest.format === 'html') {
    const template = fs.readFileSync(TEMPLATE, 'utf8');
    const listed = resolved.map(({ slug, title, phone }) => ({ slug, title, phone }));
    for (const screen of resolved) pages.set(screen.slug, renderPage(template, screen, listed));
    for (const name of fs.readdirSync(versionDir)) {
      const match = /^([a-z0-9-]+)\.html$/.exec(name);
      if (match && !['index', 'prototype'].includes(match[1]) && !pages.has(match[1])) unlinkIfPresent(path.join(versionDir, name));
    }
    for (const [slug, text] of pages) put(path.join(versionDir, `${slug}.html`), text);
    put(path.join(versionDir, 'index.html'), renderGallery({
      version: manifest.version, note: manifest.note, screens: resolved, bases: work.kept, handOver: !preview,
    }));
  }
  keepBases(versionDir, work.kept);
  put(path.join(versionDir, 'manifest.json'), json(manifest));
  return pages;
}

/**
 * The version's copies of the references its screens were built from,
 * `base/<reference>.html`: exactly those in `kept`, so a copy a preview made
 * for a base the turn then changed is removed, and the folder goes with its
 * last copy.
 */
function keepBases(versionDir, kept) {
  const dir = path.join(versionDir, 'base');
  const wanted = new Set(kept.map(each => `${each.base}.html`));
  let have = [];
  try {
    have = fs.readdirSync(dir);
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Refusal('folder-unwritable', `${dir} could not be read: ${err.message}`);
  }
  for (const name of have) if (!wanted.has(name)) unlinkIfPresent(path.join(dir, name));
  if (kept.length === 0) {
    try {
      if (have.length) fs.rmdirSync(dir);
    } catch (err) {
      throw new Refusal('folder-unwritable', `${dir} could not be removed: ${err.message}`);
    }
    return;
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    throw new Refusal('folder-unwritable', `${dir} could not be created: ${err.message}`);
  }
  for (const each of kept) put(path.join(dir, `${each.base}.html`), fs.readFileSync(each.from, 'utf8'));
}

/** The slugs of the version `latest` names before this publish; none when it cannot be read. */
function previousSlugs(where, latest) {
  if (latest === null) return [];
  try {
    return readManifest(where.dir(latest)).screens.map(screen => screen.slug);
  } catch {
    return [];
  }
}

/**
 * Take the folder's lock, `versions/.lock`; returns its release. `held` and
 * `unwritable` finish the two refusals' messages for the caller: what was not
 * written and what to run again.
 */
function lockFolder(where, { held, unwritable }) {
  try {
    return claimLock(where.lock, { code: 'index-locked', unwritable: 'folder-unwritable' });
  } catch (err) {
    if (err instanceof Refusal && err.code === 'index-locked') {
      throw new Refusal('index-locked', `${where.lock} is held, so another turn is publishing into this folder. ${held}`);
    }
    // The lock primitive maps its directory creation but lets the lock file's
    // own open fail raw (a read-only versions folder gives EACCES), so every
    // other fault taking the lock is a write fault here, never exit 2.
    const reason = err instanceof Refusal ? err.message.replace(/^[a-z-]+: /, '') : err.message;
    if ((err instanceof Refusal && err.code === 'folder-unwritable') || (!(err instanceof Refusal) && typeof err.code === 'string')) {
      throw new Refusal('folder-unwritable', `${where.lock} could not be taken: ${reason}. ${unwritable}`);
    }
    throw err;
  }
}

/** The run's folder: beside `--record` when it is given, else the task folder. */
function runFolderOf(flags) {
  return flags.record === undefined ? flags['task-path'] : path.dirname(flags.record);
}

/**
 * The viewer's data and then its shell, in the folder's root (`LAYOUT.viewer`); the caller holds the lock.
 * `dataLanded` is called between the two, so a caller can say the data was written when the shell's write fails.
 */
function writeViewer(flags, where, dataLanded = () => {}) {
  const data = viewerData(where, runFolderOf(flags));
  const files = { data: path.join(where.root, LAYOUT.viewer.data), shell: path.join(where.root, LAYOUT.viewer.shell) };
  put(files.data, viewerDataScript(data));
  dataLanded();
  put(files.shell, fs.readFileSync(SHELL, 'utf8'));
  return { ...files, data_value: data };
}

function publish(flags, where, subdir, work) {
  const { versionDir } = work;
  const { version } = work.manifest;
  const release = lockFolder(where, {
    held: 'Nothing was written and the input file is kept; run finish again in a moment (a lock older than a minute is a crashed turn\'s leftover and is reclaimed).',
    unwritable: 'Nothing was published and the input file is kept; make the folder writable and run finish again.',
  });

  const landed = [];
  let indexLanded = false;
  try {
    const index = readIndex(where.index);
    if (published(index, version)) throw versionPublished(version);

    const pages = writeVersion(work, { preview: false });
    landed.push(`the version's files in ${versionDir}`);

    const entry = {
      version, created: work.created, note: work.manifest.note, parent: work.manifest.parent, changed: work.result.changed,
      ...(work.result.restyled ? { restyled: work.result.restyled } : {}),
      format: work.manifest.format,
      ...(work.manifest.clickable ? { clickable: work.manifest.clickable } : {}),
    };
    const clickable = entry.clickable !== undefined;
    put(where.index, json(withEntry(index, entry)));
    indexLanded = true;
    landed.push(clickable ? `the index entry, with ${index.latest} kept as latest` : `the index entry, with ${version} as latest`);

    // The version stylesheet: an html sketch keeps the one it was drawn with,
    // its groups' additions joined in; any other version keeps none.
    const stylesheet = path.join(versionDir, STYLESHEET);
    if (work.stylesheet !== undefined) {
      put(stylesheet, work.stylesheet);
      landed.push(`the version stylesheet ${STYLESHEET}`);
    } else if (fs.lstatSync(stylesheet, { throwIfNoEntry: false })) {
      unlinkIfPresent(stylesheet);
      landed.push(`the removal of the version's ${STYLESHEET}, which only an html sketch keeps`);
    }

    // A clickable version is never the latest: the flat view and the INDEX rows stay the latest's.
    const before = clickable ? [] : previousSlugs(where, index.latest);
    const now = new Set(work.result.screens);
    if (!clickable) {
      for (const slug of before) if (!now.has(slug)) unlinkIfPresent(path.join(where.root, `${slug}.html`));
      if (work.manifest.format === 'scope') {
        unlinkIfPresent(path.join(where.root, '.mockups.json'));
        unlinkIfPresent(path.join(where.root, 'ascii-mockups.md'));
        put(path.join(where.root, 'scope.md'), fs.readFileSync(path.join(versionDir, 'scope.md'), 'utf8'));
      } else {
        for (const [slug, text] of pages) put(path.join(where.root, `${slug}.html`), text);
        put(path.join(where.root, '.mockups.json'), json(mockupsJson(work.resolved)));
        if (work.manifest.format === 'ascii') {
          put(path.join(where.root, 'ascii-mockups.md'), fs.readFileSync(path.join(versionDir, 'ascii-mockups.md'), 'utf8'));
        }
        unlinkIfPresent(path.join(where.root, 'scope.md'));
      }
      landed.push('the flat latest view');
    }

    writeViewer(flags, where, () => landed.push('the viewer data'));
    landed.pop();
    landed.push('the shell and its data');

    if (flags.index !== undefined && !clickable) {
      const file = path.resolve(flags['task-path'], relativeInside(flags.index, 'index'));
      let existing = null;
      try {
        existing = fs.readFileSync(file, 'utf8');
      } catch (err) {
        if (err.code !== 'ENOENT') throw new Refusal('folder-unwritable', `${file} could not be read: ${err.message}`);
      }
      put(file, rewriteIndex(existing, {
        subdir,
        format: work.manifest.format,
        owned: new Set([...before, ...now]),
        screens: work.resolved,
        scope: work.scope ? { version, title: work.scope.parsed.title } : null,
      }));
      landed.push('the INDEX rows');
    }

    if (flags.record !== undefined) {
      put(flags.record, json(work.result));
      landed.push('the run record');
    }

    for (const input of work.inputs) consume(input);
    landed.push('the input files consumed');
    removeDrawing(versionDir);
    sweepAbandoned(where, index, version);
  } catch (err) {
    if (err instanceof Refusal && err.code === 'folder-unwritable') {
      // The index entry is the publish: before it lands, files in the version
      // folder are a draft finish rewrites, and the input is still there.
      const what = indexLanded
        ? `Already landed: ${landed.join('; ')}. ${version} is published, so do not run finish for it again; fix the folder's permissions and start the next turn, which rewrites the flat view and the rows.`
        : landed.length
          ? `Already landed: ${landed.join('; ')}. The index entry did not land, so nothing was published and the input file is kept; make the folder writable and run finish again.`
          : 'Nothing was published and the input file is kept; make the folder writable and run finish again.';
      throw new Refusal('folder-unwritable', `${err.message.replace(/^[a-z-]+: /, '')}. ${what}`);
    }
    throw err;
  } finally {
    release();
  }
}

/**
 * The version's drawing folder, `.draw/`, removed once the version is
 * published, with any file in it left unread: only after it is checked to be
 * a folder and not a link, and a link is removed alone, never followed.
 */
function removeDrawing(versionDir) {
  const dir = path.join(versionDir, DRAW_DIR);
  try {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isDirectory() && !stat.isSymbolicLink()) fs.rmSync(dir, { recursive: true, force: true });
    else fs.unlinkSync(dir);
  } catch (err) {
    throw new Refusal('folder-unwritable', `${dir} could not be removed: ${err.message}`);
  }
}

/**
 * The version folders an earlier `begin` left and no turn drew in, removed at
 * a publish under the index lock: each numbered below the version published,
 * not in the index, and holding nothing but `style.css` and an empty `.draw/`
 * — a `begin` called again in the same turn leaves one behind. A folder with
 * anything else in it is another turn's work and stays. Best effort: a folder
 * that cannot be read or removed is left, and the publish stands.
 */
function sweepAbandoned(where, index, version) {
  let dirents = [];
  try {
    dirents = fs.readdirSync(where.versions, { withFileTypes: true });
  } catch {
    return;
  }
  const below = versionNumber(version);
  for (const dirent of dirents) {
    if (!dirent.isDirectory() || !isVersion(dirent.name) || versionNumber(dirent.name) >= below || published(index, dirent.name)) continue;
    const dir = where.dir(dirent.name);
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const untouched = entries.every(entry => (entry.name === STYLESHEET && entry.isFile())
        || (entry.name === DRAW_DIR && entry.isDirectory() && fs.readdirSync(path.join(dir, DRAW_DIR)).length === 0));
      if (untouched) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // left as it is: a folder the sweep cannot read is no folder it removes
    }
  }
}

const versionPublished = version => new Refusal('version-published',
  `${version} is already in versions/index.json, so it was published by an earlier finish. Nothing was written; begin a new version for further changes.`);

function finish(flags) {
  const subdir = relativeInside(flags.subdir ?? DEFAULT_SUBDIR, 'subdir');
  if (flags.version === undefined) throw new UsageError('finish needs --version');
  if (flags.record !== undefined && !path.isAbsolute(flags.record)) {
    throw new UsageError(`--record must be an absolute path, and was ${flags.record}`);
  }
  if (flags.index !== undefined) relativeInside(flags.index, 'index');
  const where = layout(flags['task-path'], subdir);
  const version = flags.version;
  const versionDir = isVersion(version) ? where.dir(version) : null;
  if (versionDir === null || !fs.statSync(versionDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Refusal('version-unknown',
      `${version} has no version folder under ${where.versions}. Nothing was written; run begin to allocate a version, and finish the id it prints.`);
  }
  const index = readIndex(where.index);
  if (published(index, version)) throw versionPublished(version);

  const work = plan(flags, where, subdir, index, version);
  if (flags.preview) {
    try {
      writeVersion(work, { preview: true });
    } catch (err) {
      if (err instanceof Refusal && err.code === 'folder-unwritable') {
        throw new Refusal('folder-unwritable', `${err.message.replace(/^[a-z-]+: /, '')}. Nothing was published and the input file is kept; make the folder writable and run finish again.`);
      }
      throw err;
    }
    return { ok: true, preview: true, ...work.result, values: work.values, ...warned(work) };
  }
  publish(flags, where, subdir, work);
  return { ok: true, ...work.result, values: work.values, ...warned(work), ...picturesDue(work) };
}

/**
 * The pictures a published html version declares, as `{pictures: {due}}`,
 * printed beside the result and never part of it, of the values or of the run
 * record: while `finish` prints it the turn still owes its pictures step
 * (`capture`). An ascii or a written version declares none and prints no key.
 */
function picturesDue(work) {
  const due = work.manifest.screens.reduce((count, screen) => count + (Array.isArray(screen.captures) ? screen.captures.length : 0), 0);
  return due > 0 ? { pictures: { due } } : {};
}

/** The warnings `finish` prints beside its result; the key is absent when there are none. */
const warned = work => (work.warnings?.length ? { warnings: work.warnings } : {});

/**
 * Whether a person is at the terminal for this turn, read off the run that holds
 * it. The run's state sits beside `--record` when there is one, since a later
 * turn's task path may hold an earlier run's state, and otherwise in the task
 * path. No state means no run: an inline call or a terminal turn. A state that
 * cannot be read throws, and a turn that cannot tell opens nothing.
 */
function personAtTerminal(flags) {
  const runDir = runFolderOf(flags);
  return isTerminalDriver(parseState(fs.readFileSync(path.join(runDir, 'orchestrator-state.yml'), 'utf8')));
}

/**
 * Open a published html version's gallery, or a written version's page, once, as a file in the default
 * browser; a version is published once, so this runs once for it. Never under a
 * cockpit or a dispatch driver. Silent: a failed open leaves the turn as it was,
 * and the close still names the path.
 */
function openGallery(flags, result) {
  try {
    if (result.preview || result.gallery === null || optedOut()) return;
    let terminal;
    try {
      terminal = personAtTerminal(flags);
    } catch (err) {
      if (err.code !== 'ENOENT') return;
      terminal = true;
    }
    if (terminal) openFile(path.resolve(flags['task-path'], result.gallery));
  } catch {
    // Best effort: nothing about opening a page may touch the turn.
  }
}

// ---------------------------------------------------------------- grounding

/** The input file is not what `ground-seal` can read: a link, not a file, not the declared shape. */
class MalformedSources extends Refusal {
  constructor(message) {
    super('sources-file-malformed', `${message}. Nothing was written and the input file is kept; correct it and run ground-seal again.`);
  }
}

function groundDirs(flags) {
  return { pack: path.resolve(flags.pack), root: path.resolve(flags.root ?? process.cwd()) };
}

/** The names `--existing` gives, or null without it. */
const existingOf = flags => (flags.existing === undefined ? null : namesOf(flags.existing));

/** What the build marker holds: `{started, plan?}`, `{}` when it is not JSON, null when there is none. */
function readMarker(pack) {
  let text;
  try {
    text = fs.readFileSync(path.join(pack, BUILD_MARKER), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    return {};
  }
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

/** The files every pack holds; a sealed pack without one was cleared for a full build that never finished. */
const FRAME_FILES = ['tokens.md', 'shell.html'];

/**
 * The plan for this pack and these flags (`groundPlan`). A sealed pack whose
 * tokens or shell are gone — a full build cleared and never sealed — is
 * finished in full. With `malformedFull`, a
 * `grounding.json` that cannot be read plans a full rebuild instead of
 * refusing.
 */
function planFor(flags, pack, root, { malformedFull = false } = {}) {
  const names = existingOf(flags);
  const all = flags.all === true;
  let document;
  try {
    document = readGrounding(pack);
  } catch (err) {
    if (malformedFull && err instanceof Refusal && err.code === 'grounding-malformed') {
      return { document: null, moved: { changed: [], gone: [] }, plan: groundPlan(null, {}, { names, all, malformed: true }) };
    }
    throw err;
  }
  const moved = document === null ? { changed: [], gone: [] } : compare(root, document);
  const plan = groundPlan(document, moved, {
    names,
    all,
    narrow: flags.narrow === true,
    schemaOlder: document !== null && document.schema_version < GROUNDING_SCHEMA_VERSION,
    unfinished: document !== null && FRAME_FILES.some(name => !fs.statSync(path.join(pack, name), { throwIfNoEntry: false })?.isFile()),
  });
  return { document, moved, plan };
}

/**
 * Start a build. Without `--plan`: empty the pack but for `grounding.json`,
 * then record the start, so the seal can tell a pack written for this build
 * from one carried over or patched. With `--plan`: work out the plan
 * (`planFor`) and clear what it draws — all of it for a full rebuild; for a
 * refresh only the pages it redraws, and `strings/` when it draws the
 * strings; nothing for `none`, which starts no build — and keep the plan in
 * the marker, which the seal reads.
 */
function groundClear(flags) {
  const { pack, root } = groundDirs(flags);
  if (flags.plan !== true && (flags.all === true || flags.existing !== undefined || flags.narrow === true)) {
    throw new UsageError('ground-clear takes --all, --existing and --narrow only with --plan');
  }
  const planned = flags.plan === true ? planFor(flags, pack, root, { malformedFull: true }).plan : null;
  if (planned?.kind === 'none') return { ok: true, pack, cleared: 0, started: null, plan: planned };
  if (planned?.kind === 'refresh') return clearForRefresh(pack, planned);
  let entries;
  try {
    entries = fs.readdirSync(pack);
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Refusal('folder-unwritable', `${pack} could not be read (${err.message}). Nothing was deleted; make --pack the pack folder and run ground-clear again.`);
    entries = null;
  }
  const held = (entries ?? []).filter(name => name !== PACK_IGNORE);
  if (held.length && !held.includes(GROUNDING_FILE) && !held.includes(BUILD_MARKER)) {
    throw new Refusal('not-a-pack',
      `${pack} holds files but no ${GROUNDING_FILE} and no build marker, so it is not a grounding pack. Nothing was deleted; pass the pack folder as --pack, or empty this folder yourself if it really is the pack.`);
  }
  const doomed = held.filter(name => name !== GROUNDING_FILE);
  try {
    fs.mkdirSync(pack, { recursive: true });
    for (const name of doomed) fs.rmSync(path.join(pack, name), { recursive: true, force: true });
  } catch (err) {
    throw new Refusal('folder-unwritable', `${pack} could not be cleared (${err.message}). Some files may be gone; make the pack folder writable and run ground-clear again.`);
  }
  const started = markStart(pack, planned);
  return { ok: true, pack, cleared: doomed.length, started, ...(planned === null ? {} : { plan: planned }) };
}

/** Write the build marker, with the plan when there is one, and keep the build's scratch out of git. */
function markStart(pack, plan) {
  const started = stamp();
  try {
    put(path.join(pack, BUILD_MARKER), json(plan === null ? { started } : { started, plan }));
    ignoreScratch(pack);
  } catch (err) {
    if (err instanceof Refusal && err.code === 'folder-unwritable') {
      throw new Refusal('folder-unwritable', `${err.message.replace(/^[a-z-]+: /, '')}. The pack was cleared but its build was not started; make the pack folder writable and run ground-clear again.`);
    }
    throw err;
  }
  return started;
}

/**
 * Clear for a refresh: the pages it redraws, `strings/` when it draws the
 * strings, the tokens and the shell when it checks the frame, and any agent
 * input a stopped build left. Every other file stays as it was sealed.
 */
function clearForRefresh(pack, plan) {
  const doomed = [
    ...(plan.frame_check ? FRAME_FILES : []),
    ...plan.redraw.map(each => path.join('reference', `${each.slug}.html`)),
    ...(plan.strings ? ['strings'] : []),
    SOURCES_PARTS,
    '.sources.json',
  ].filter(rel => fs.existsSync(path.join(pack, rel)));
  try {
    for (const rel of doomed) fs.rmSync(path.join(pack, rel), { recursive: true, force: true });
  } catch (err) {
    throw new Refusal('folder-unwritable', `${pack} could not be cleared (${err.message}). Some files may be gone; make the pack folder writable and run ground-clear again.`);
  }
  const started = markStart(pack, plan);
  return { ok: true, pack, cleared: doomed.filter(rel => rel !== SOURCES_PARTS && rel !== '.sources.json').length, started, plan };
}

/** The frame agent's input is not what `ground-frame` can compare: a link, not a file, not the declared shape, or with no facts. */
class MalformedFrame extends Refusal {
  constructor(message) {
    super('sources-file-malformed',
      `${message}. Nothing was decided and the input file is kept; correct it with the same facts, and run ground-frame again.`);
  }
}

/**
 * The facts the frame agent recorded in `.sources/frame.json`. A file that is
 * not there, or that does not hold them in their shape, is refused: it says
 * nothing about whether the frame changed.
 */
function frameFacts(pack) {
  const file = path.join(pack, SOURCES_PARTS, 'frame.json');
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) {
    throw new Refusal('sources-file-missing',
      `${file} does not exist, so the frame drawn again has no facts to compare. Nothing was decided; have the frame agent write its sources and facts there and run ground-frame again. ${FRAME_SHAPE}.`);
  }
  const { document } = readBuildInput({ file, name: `${SOURCES_PARTS}/frame.json`, shape: SOURCES_PART }, MalformedFrame);
  if (document.frame === undefined) throw new MalformedFrame(`${file} records no "frame", the facts the check compares. ${FRAME_SHAPE}`);
  return document.frame;
}

/**
 * Decide a frame check once its frame agent has returned. The facts it
 * recorded are compared with what the seal kept, the part whose sources
 * changed and no other (`compareFrame`); facts that are missing or malformed
 * are refused and decide nothing. `compared` names the parts compared, empty
 * when the pack holds nothing to compare them with. The same frame
 * leaves the plan as it was: the refresh goes on. A changed frame widens it
 * to a full rebuild — every page and the strings cleared, the frame just
 * drawn and its input kept, the marker's start kept — unless the plan is
 * narrow, which goes on as planned and has the seal mark every page it keeps
 * as drawn under an older frame. The outcome is kept in the marker, so a
 * second call prints it again and the seal reads it.
 */
function groundFrame(flags) {
  const { pack, root } = groundDirs(flags);
  const marker = readMarker(pack);
  const plan = marker?.plan;
  if (marker?.frame === undefined && !plan?.frame_check) {
    throw new Refusal('frame-not-planned',
      `${pack} has no build under way whose plan checks the frame: ground-frame decides the check that ground-clear --plan started, once its frame agent has returned. Nothing was written; take the plan with ground-status, and run ground-frame only after clearing for a plan whose frame_check is true.`);
  }
  const keep = plan => plan.redraw.map(each => each.slug);
  const leftStale = (document, plan) => referencesOf(document).map(each => each.slug).filter(slug => !keep(plan).includes(slug));
  if (marker.frame !== undefined) {
    const document = readGrounding(pack);
    return { ok: true, pack, frame: marker.frame, compared: marker.frame_compared ?? [], plan, ...(marker.frame === 'changed' && plan.narrow ? { left_stale: leftStale(document, plan) } : {}) };
  }
  const before = readGrounding(pack);
  const facts = frameFacts(pack);
  const moved = compare(root, before);
  const { frame, compared, reasons } = compareFrame(before, moved, facts);
  // The marker's time is the build's start, which the seal holds every file
  // drawn to: the decision is written into it with that time kept.
  const markerFile = path.join(pack, BUILD_MARKER);
  const startedAt = fs.statSync(markerFile).mtime;
  const write = value => {
    try {
      put(markerFile, json(value));
      fs.utimesSync(markerFile, startedAt, startedAt);
    } catch (err) {
      if (err instanceof Refusal && err.code === 'folder-unwritable') {
        throw new Refusal('folder-unwritable', `${err.message.replace(/^[a-z-]+: /, '')}. Nothing was decided; make the pack folder writable and run ground-frame again.`);
      }
      throw err;
    }
  };
  if (frame === 'same' || plan.narrow) {
    write({ ...marker, frame, frame_compared: compared });
    return { ok: true, pack, frame, compared, plan, ...(frame === 'changed' ? { left_stale: leftStale(before, plan) } : {}) };
  }
  const widened = groundPlan(before, moved, {
    names: plan.add.length ? plan.add.map(each => each.name) : null, frameChanged: reasons, frameDrawn: true,
  });
  try {
    for (const rel of ['reference', 'strings']) fs.rmSync(path.join(pack, rel), { recursive: true, force: true });
  } catch (err) {
    throw new Refusal('folder-unwritable', `${pack} could not be cleared (${err.message}). Some pages may be gone; make the pack folder writable and run ground-frame again.`);
  }
  write({ ...marker, plan: widened, frame, frame_compared: compared });
  return { ok: true, pack, frame, compared, plan: widened };
}

/** One input file of a build, held to the input-file rule and its declared shape; what is wrong with it is thrown as `Usage`. */
function readBuildInput(input, Usage) {
  const file = anchoredFile({ given: input.file, expected: input.file, noun: `the input file ${input.name}`, beside: 'in the pack folder', Usage });
  let document;
  try {
    document = JSON.parse(readFileText(file, `the input file ${input.name}`, Usage));
  } catch (err) {
    if (err instanceof Refusal) throw err;
    throw new Usage(`${input.file} is not JSON (${err.message})`);
  }
  const found = departures(document, { type: 'object', keys: input.shape }, input.name);
  if (found.length) {
    const shape = found.some(each => each.includes(`${input.name}.frame`)) ? `. ${FRAME_SHAPE}` : '';
    throw new Usage(`${input.file} does not have the declared shape: ${found.slice(0, 5).join('; ')}${shape}`);
  }
  return { file, document };
}

/**
 * Read the seal's input: `.sources.json`, which one writer writes, and every
 * `.sources/<group>.json`, which each drawing agent writes for its own group,
 * merged into one `{sources, images, references, dropped}`. Returns the files
 * read and the merge; a missing input is `sources-file-missing`.
 */
function readSealInput(pack) {
  const single = path.join(pack, '.sources.json');
  const partsDir = path.join(pack, SOURCES_PARTS);
  const inputs = [];
  try {
    fs.lstatSync(single);
    inputs.push({ file: single, name: '.sources.json', shape: SOURCES_FILE });
  } catch (err) {
    if (err.code !== 'ENOENT') throw new MalformedSources(`${single} could not be read (${err.message})`);
  }
  let parts = [];
  try {
    if (fs.lstatSync(partsDir).isDirectory()) parts = fs.readdirSync(partsDir).filter(name => name.endsWith('.json')).sort();
  } catch (err) {
    if (err.code !== 'ENOENT') throw new MalformedSources(`${partsDir} could not be read (${err.message})`);
  }
  for (const name of parts) inputs.push({ file: path.join(partsDir, name), name: `${SOURCES_PARTS}/${name}`, shape: SOURCES_PART });
  if (!inputs.length) {
    throw new Refusal('sources-file-missing',
      `${single} does not exist, and ${partsDir} holds no input file. Nothing was written; write the list of sources and images there and run ground-seal again.`);
  }
  const merged = { sources: [], images: [], references: [], dropped: [] };
  let frame = null;
  const files = [];
  for (const input of inputs) {
    const { file, document } = readBuildInput(input, MalformedSources);
    for (const key of Object.keys(merged)) merged[key].push(...(document[key] ?? []).map(each => (typeof each === 'object' ? { ...each, from: input.file } : each)));
    if (document.frame !== undefined) {
      if (frame !== null) throw new MalformedSources(`${input.file} records the frame's facts, and another input file already does: one frame agent draws the frame`);
      frame = document.frame;
    }
    files.push(file);
  }
  return { files, merged: { ...merged, frame } };
}

/**
 * Seal the pack. A build `ground-clear` started without a plan, or with a full
 * one, is sealed whole: every source and image hashed and every page
 * recorded. A refresh keeps everything it did not draw as it was sealed.
 * Either way `last_build` records what was drawn and why.
 */
function groundSeal(flags) {
  const { pack, root } = groundDirs(flags);
  const { files, merged } = readSealInput(pack);
  const marker = readMarker(pack);
  let before = null;
  try {
    before = readGrounding(pack);
  } catch {
    before = null;
  }
  const check = marker?.frame === undefined ? null : { frame: marker.frame, frame_compared: marker.frame_compared ?? [] };
  const sealed = marker?.plan?.kind === 'refresh'
    ? sealRefresh({ pack, root, merged, plan: marker.plan, before, check })
    : sealFull({ pack, root, merged, plan: marker?.plan ?? null, before, check });
  try {
    put(path.join(pack, GROUNDING_FILE), json(sealed.grounding));
  } catch (err) {
    if (err instanceof Refusal && err.code === 'folder-unwritable') {
      throw new Refusal('folder-unwritable', `${err.message.replace(/^[a-z-]+: /, '')}. Nothing was written and the input file is kept; make the pack folder writable and run ground-seal again.`);
    }
    throw err;
  }
  for (const file of files) consume(file);
  const { digest } = sealed.grounding;
  try {
    fs.rmSync(path.join(pack, SOURCES_PARTS), { recursive: true, force: true });
    unlinkIfPresent(path.join(pack, BUILD_MARKER));
  } catch (err) {
    throw new Refusal('folder-unwritable', `${err.message.replace(/^[a-z-]+: /, '')}. The pack is sealed (digest ${digest}), but its build marker is left; delete ${BUILD_MARKER} from the pack folder by hand and never commit it.`);
  }
  return {
    ok: true, digest, sources: sealed.grounding.sources.length, images: sealed.grounding.images.length, build: sealed.grounding.last_build,
    stale: referenceStates(sealed.grounding, compare(root, sealed.grounding)).filter(each => each.stale).map(each => each.slug),
  };
}

const sourceMissing = (root, what) => new Refusal('source-missing',
  `${what}. Nothing was written and the input file is kept; correct the path (relative to ${root}) or drop the entry, and run ground-seal again.`);

/** A project-relative path from an input file, or `sources-file-malformed`. */
function relativeSource(given, file) {
  const rel = inside(given);
  if (rel === null) throw new MalformedSources(`${file} names ${given}, which is not a path inside the project root`);
  return rel;
}

/** One source hashed under `root` as `grounding.json` records it, or `source-missing`. */
function recordSource(root, each, rel) {
  const hashed = hashSource(root, { ...each, path: rel });
  if (hashed === null) {
    throw sourceMissing(root, hashesPackage({ ...each, path: rel }) && fs.existsSync(path.join(root, rel))
      ? `${rel} does not list the package ${each.package}`
      : `${rel} is not a file under ${root}`);
  }
  return {
    path: rel,
    hash: hashed.hash,
    kind: each.kind,
    ...(hashed.version === undefined ? {} : { package: each.package, version: hashed.version }),
  };
}

/**
 * The references an input lists, checked and with their sources recorded: a
 * source `sources` does not hold is hashed as a `screen` source, so a change
 * to it stales the pack for that screen and no other. `taken` is the slugs
 * already used.
 */
function recordReferences({ pack, root, listed, sources, taken = [], hashAgain = () => false }) {
  const references = [];
  for (const each of listed) {
    const where = `${each.from} lists the reference`;
    if (!isSlug(each.slug)) throw new MalformedSources(`${where} ${JSON.stringify(each.slug)}, which is not a slug (lowercase letters and digits joined by single hyphens)`);
    if ([...taken, ...references.map(other => other.slug)].includes(each.slug)) throw new MalformedSources(`${where} "${each.slug}", a slug an earlier reference already has`);
    if (!fs.statSync(referencePage(pack, each.slug), { throwIfNoEntry: false })?.isFile()) {
      throw new MalformedSources(`${where} "${each.slug}", and the pack holds no reference/${each.slug}.html for it`);
    }
    if (each.sources.length === 0) throw new MalformedSources(`${where} "${each.slug}" with no source: a reference page is drawn from the files that produce its screen`);
    const backing = [];
    for (const given of each.sources) {
      const rel = relativeSource(given, each.from);
      const at = sources.findIndex(source => source.path === rel);
      if (at < 0) sources.push(recordSource(root, { kind: 'screen' }, rel));
      else if (hashAgain(sources[at])) sources[at] = recordSource(root, sources[at], rel);
      if (!backing.includes(rel)) backing.push(rel);
    }
    references.push({ slug: each.slug, title: each.title, sources: backing });
  }
  return references;
}

/** The images an input lists, hashed. */
function recordImages(root, listed) {
  const images = [];
  for (const each of listed) {
    const rel = relativeSource(each.path, each.from);
    if (images.some(image => image.path === rel)) continue;
    let bytes;
    try {
      bytes = fs.statSync(path.join(root, rel)).isFile() ? fs.readFileSync(path.join(root, rel)) : null;
    } catch {
      bytes = null;
    }
    if (bytes === null) throw sourceMissing(root, `${rel} is not a file under ${root}`);
    images.push({ path: rel, hash: blobHash(bytes) });
  }
  return images;
}

/**
 * The pages re-sealed with no redraw since the previous build, as the record
 * a seal carries: those of a `reseal` record the pack holds, none otherwise.
 */
const resealedSince = before => (before?.last_build?.kind === 'reseal' && before.last_build.resealed?.length ? { resealed: before.last_build.resealed } : {});

/** Seal a whole build: the pack must have been cleared for it, and written since. */
function sealFull({ pack, root, merged, plan, before, check }) {
  const sources = [];
  for (const each of merged.sources) {
    const rel = relativeSource(each.path, each.from);
    if (!sources.some(source => source.path === rel)) sources.push(recordSource(root, each, rel));
  }
  const references = recordReferences({ pack, root, listed: merged.references, sources });
  const images = recordImages(root, merged.images);

  // A pack sealed before must have been cleared for this build and written
  // since: the marker is the proof, and no file's checkout time is. A file
  // older than the marker was carried over with its times kept. Equal times
  // pass, so a coarse clock only errs toward accepting. A first build, with
  // no grounding.json, needs no marker.
  const started = markedAt(path.join(pack, BUILD_MARKER));
  if (started === null && fs.existsSync(path.join(pack, GROUNDING_FILE))) {
    throw new Refusal('pack-not-cleared',
      `${pack} was sealed before and was not cleared for this build: a full rebuild starts with ground-clear and writes every file afresh from the sources, never by patching the old pack. Nothing was written and the input file is kept; run ground-clear, build every file again, write .sources.json and run ground-seal again.`);
  }
  if (started !== null) {
    const leftover = packFiles(pack).filter(rel => fs.statSync(path.join(pack, rel)).mtimeMs < started);
    if (leftover.length) {
      throw new Refusal('pack-not-rebuilt',
        `${leftover.join(', ')} ${leftover.length === 1 ? 'is' : 'are'} older than the pack's clear, so ${leftover.length === 1 ? 'it was' : 'they were'} carried over rather than written for this build: a full rebuild builds every file afresh from the sources, never by patching the old pack. Nothing was written and the input file is kept; rebuild ${leftover.length === 1 ? 'it' : 'them'} from the sources (or delete what the build no longer makes) and run ground-seal again.`);
    }
  }

  // The pack folder's files are hashed into the digest as they are now; the
  // input files are dot-files and are not among them.
  const digest = digestOf({ schema: GROUNDING_SCHEMA_VERSION, sources, images, pack });
  const had = referencesOf(before).map(each => each.slug);
  const now = references.map(each => each.slug);
  const behind = new Map((plan?.redraw ?? []).map(each => [each.slug, each.sources]));
  const lastBuild = {
    at: stamp(),
    kind: 'full',
    why: plan?.why ?? [before === null ? 'pack-missing' : 'asked'],
    redrawn: now.filter(slug => had.includes(slug)).map(slug => ({ slug, why: 'full', sources: behind.get(slug) ?? [] })),
    added: now.filter(slug => !had.includes(slug)),
    dropped: had.filter(slug => !now.includes(slug)),
    strings: true,
    kept: 0,
    ...check,
    ...resealedSince(before),
  };
  return {
    grounding: {
      schema_version: GROUNDING_SCHEMA_VERSION, built: lastBuild.at, sources, images, references, last_build: lastBuild, digest,
      ...(merged.frame === null ? {} : { frame: frameRecord(merged.frame) }),
    },
  };
}

/**
 * Seal a refresh. Every page the plan redraws is drawn again since the clear
 * or dropped by its agent, and an added page is one the pack did not record;
 * a reference the plan does not draw is refused. Only the sources of the
 * pages drawn, and the i18n sources when the strings were drawn, are hashed
 * again; a screen source no reference lists any more goes; every other hash
 * stays as it was sealed, so a refresh never makes a page it did not draw
 * read fresh. A narrow refresh draws no page for sharing a source, so it
 * records on each page it keeps the sources it hashed again under it
 * (`stale_sources`). `last_build.strings` is true when the plan drew the
 * strings or a drawing agent updated a file of theirs with its page.
 */
function sealRefresh({ pack, root, merged, plan, before, check }) {
  if (before === null) {
    throw new Refusal('pack-not-cleared',
      `${pack} holds no readable ${GROUNDING_FILE}, so there is nothing to refresh. Nothing was written and the input file is kept; run ground-clear --plan again, which plans a full rebuild, and build every file.`);
  }
  const started = markedAt(path.join(pack, BUILD_MARKER));
  const recorded = referencesOf(before);
  const planned = new Set(plan.redraw.map(each => each.slug));
  const dropped = [...new Set(merged.dropped)];
  for (const slug of dropped) {
    if (!planned.has(slug)) throw new MalformedSources(`An input file drops "${slug}", which this refresh does not redraw`);
  }
  for (const each of merged.references) {
    const known = recorded.some(reference => reference.slug === each.slug);
    if (known && !planned.has(each.slug)) {
      throw new MalformedSources(`${each.from} lists the reference "${each.slug}", which this refresh does not redraw: a page left out of the plan stays as it was sealed`);
    }
    if (!known && plan.add.length === 0) {
      throw new MalformedSources(`${each.from} lists the new reference "${each.slug}", and this refresh adds no page`);
    }
  }
  const drawn = new Set(merged.references.map(each => each.slug));
  const undone = [...planned].filter(slug => !drawn.has(slug) && !dropped.includes(slug));
  const stale = [...drawn].filter(slug => (fs.statSync(referencePage(pack, slug), { throwIfNoEntry: false })?.mtimeMs ?? Infinity) < started)
    .map(slug => `reference/${slug}.html`);
  const stringsFiles = packFiles(pack).filter(rel => rel.startsWith('strings/'));
  const oldStrings = stringsFiles.filter(rel => fs.statSync(path.join(pack, rel)).mtimeMs < started);
  if (plan.strings) stale.push(...oldStrings);
  if (plan.frame_check) {
    stale.push(...FRAME_FILES.filter(rel => (fs.statSync(path.join(pack, rel), { throwIfNoEntry: false })?.mtimeMs ?? -Infinity) < started));
  }
  if (undone.length || stale.length) {
    const what = [
      ...undone.map(slug => `reference/${slug}.html was to be drawn again and was neither drawn nor dropped`),
      ...(stale.length ? [`${stale.join(', ')} ${stale.length === 1 ? 'is' : 'are'} older than the refresh's clear`] : []),
    ].join('; ');
    throw new Refusal('pack-not-rebuilt',
      `${what}. Nothing was written and the input file is kept; draw ${undone.length + stale.length === 1 ? 'it' : 'them'} from the sources as they are now, list ${undone.length + stale.length === 1 ? 'it' : 'them'} in an input file, and run ground-seal again.`);
  }

  let sources = before.sources.map(each => ({ ...each }));
  let images = before.images;
  if (plan.frame_check) {
    // The frame agent lists the frame's sources afresh. One the pack recorded
    // as pack-wide and the frame no longer lists stays, as a screen source with
    // its sealed hash, while a page lists it, and goes otherwise.
    const framed = merged.sources.filter(each => PACK_WIDE_KINDS.includes(each.kind));
    const listedNow = new Set(framed.map(each => relativeSource(each.path, each.from)));
    const paged = new Set(recorded.flatMap(each => each.sources));
    sources = sources.flatMap(each => {
      if (listedNow.has(each.path)) return [];
      if (!PACK_WIDE_KINDS.includes(each.kind)) return [each];
      return paged.has(each.path) ? [{ path: each.path, hash: each.hash, kind: 'screen' }] : [];
    });
    for (const each of framed) {
      const rel = relativeSource(each.path, each.from);
      if (!sources.some(source => source.path === rel)) sources.push(recordSource(root, each, rel));
    }
    if (merged.images.length) images = recordImages(root, merged.images);
  }
  if (plan.strings) {
    const i18n = merged.sources.filter(each => each.kind === 'i18n');
    if (!i18n.length) throw new MalformedSources('This refresh draws the strings again, and no input file lists an i18n source');
    // A catalogue the strings no longer use stays while a page that is kept lists it.
    const backed = new Set(recorded.filter(each => !planned.has(each.slug)).flatMap(each => each.sources));
    const listedAgain = new Set(i18n.map(each => inside(each.path)));
    sources = sources.filter(each => each.kind !== 'i18n' || (backed.has(each.path) && !listedAgain.has(each.path)));
    for (const each of i18n) {
      const rel = relativeSource(each.path, each.from);
      if (!sources.some(source => source.path === rel)) sources.push(recordSource(root, each, rel));
    }
  }
  const other = merged.sources.filter(each => !((each.kind === 'i18n' && plan.strings) || (plan.frame_check && PACK_WIDE_KINDS.includes(each.kind))));
  if (other.length) throw new MalformedSources(`${other[0].from} lists the source ${other[0].path}: a refresh records the sources of the pages it draws through those pages, i18n sources only when it draws the strings, and the frame's sources only when it draws the frame`);
  if (merged.images.length && !plan.frame_check) throw new MalformedSources(`${merged.images[0].from} lists an image: a refresh that does not draw the frame keeps the images as they were sealed`);
  if (merged.frame !== null && !plan.frame_check) throw new MalformedSources('An input file records the frame\'s facts, and this refresh does not draw the frame');

  const fresh = recordReferences({
    pack, root, listed: merged.references, sources, hashAgain: () => true,
    taken: recorded.filter(each => !planned.has(each.slug)).map(each => each.slug),
  });
  // A source that backs more than what was drawn, and changed since the clear,
  // would read fresh for pages still drawn from its old content.
  // One lockfile holds a source for each package it names, so a source is its path and its package.
  const keyOf = each => `${each.path}\n${each.package ?? ''}`;
  const sealedHash = new Map(before.sources.map(each => [keyOf(each), each.hash]));
  const keptSources = new Set(recorded.filter(each => !planned.has(each.slug)).flatMap(each => each.sources));
  // A frame drawn again has its sources hashed now, which is the point.
  const rehashed = sources.filter(each => sealedHash.has(keyOf(each)) && sealedHash.get(keyOf(each)) !== each.hash);
  const since = rehashed.filter(each => !(plan.frame_check && PACK_WIDE_KINDS.includes(each.kind))
    && (PACK_WIDE_KINDS.includes(each.kind) || (!plan.narrow && keptSources.has(each.path)) || (each.kind === 'i18n' && !plan.strings))).map(each => each.path);
  if (since.length) {
    throw new Refusal('pack-not-rebuilt',
      `${since.join(', ')} changed after this refresh was planned, and back${since.length === 1 ? 's' : ''} more than the pages it draws. Nothing was written and the input file is kept; run ground-clear --plan again, which plans for the change, and draw what it names.`);
  }
  const replaced = new Map(fresh.map(each => [each.slug, each]));
  // Under a changed frame, a page this narrow build keeps was drawn under the old one.
  const underOld = check?.frame === 'changed';
  // And a page whose source was hashed again for another one is behind that source.
  const newer = new Set(rehashed.map(each => each.path));
  const keptPage = each => {
    const behind = each.sources.filter(source => (plan.narrow && newer.has(source)) || each.stale_sources?.includes(source));
    return { ...each, ...(underOld ? { frame_stale: true } : {}), ...(behind.length ? { stale_sources: behind } : {}) };
  };
  const references = [
    ...recorded.filter(each => !dropped.includes(each.slug)).map(each => replaced.get(each.slug) ?? keptPage(each)),
    ...fresh.filter(each => !recorded.some(reference => reference.slug === each.slug)),
  ];
  const listed = new Set(references.flatMap(each => each.sources));
  sources = sources.filter(each => each.kind !== 'screen' || listed.has(each.path));
  for (const slug of dropped) unlinkIfPresent(referencePage(pack, slug));

  const digest = digestOf({ schema: before.schema_version, sources, images, pack });
  const planOf = new Map(plan.redraw.map(each => [each.slug, each]));
  const lastBuild = {
    at: stamp(),
    kind: 'refresh',
    why: [],
    redrawn: fresh.filter(each => planned.has(each.slug)).map(({ slug }) => ({ slug, why: planOf.get(slug).why, sources: planOf.get(slug).sources })),
    added: fresh.filter(each => !recorded.some(reference => reference.slug === each.slug)).map(each => each.slug),
    dropped,
    strings: Boolean(plan.strings) || oldStrings.length < stringsFiles.length,
    kept: plan.kept,
    ...(plan.frame_check ? { ...(check ?? { frame: 'changed' }), left_stale: underOld ? references.filter(each => each.frame_stale === true).map(each => each.slug) : [] } : {}),
    ...resealedSince(before),
  };
  const { digest: _old, last_build: _last, references: _references, sources: _sources, images: _images, frame: _frame, ...kept } = before;
  // A frame drawn again records its facts, or none when it recorded none; a refresh that left the frame keeps its record.
  const frame = plan.frame_check ? (merged.frame === null ? null : frameRecord(merged.frame)) : (before.frame ?? null);
  return { grounding: { ...kept, sources, images, references, last_build: lastBuild, digest, ...(frame === null ? {} : { frame }) } };
}

/** The input file is not what `ground-add` can add: a link, not a file, not the declared shape, or naming what the pack cannot take. */
class MalformedReference extends Refusal {
  constructor(message) {
    super('reference-file-malformed', `${message}. Nothing was written and the input file is kept; correct it and run ground-add again.`);
  }
}

/**
 * Add one reference page to a sealed pack. What was sealed stays as it was
 * sealed: no recorded hash is taken again, so a pack stale before the add is
 * stale after it, and a reference the pack already has is never replaced
 * here. Only the new page's own sources are hashed, and the digest is taken
 * again over the pack as it now is.
 */
function groundAdd(flags) {
  const { pack, root } = groundDirs(flags);
  const expected = path.join(pack, REFERENCE_INPUT);
  try {
    fs.lstatSync(expected);
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Refusal('reference-file-missing',
        `${expected} does not exist. Nothing was written; write the reference's slug, title and sources there and run ground-add again.`);
    }
    throw new MalformedReference(`${expected} could not be read (${err.message})`);
  }
  const file = anchoredFile({ given: expected, expected, noun: `the input file ${REFERENCE_INPUT}`, beside: 'in the pack folder', Usage: MalformedReference });
  let added;
  try {
    added = JSON.parse(readFileText(file, `the input file ${REFERENCE_INPUT}`, MalformedReference));
  } catch (err) {
    if (err instanceof Refusal) throw err;
    throw new MalformedReference(`${expected} is not JSON (${err.message})`);
  }
  const found = departures(added, { type: 'object', keys: REFERENCE_FILE }, REFERENCE_INPUT);
  if (found.length) throw new MalformedReference(`${expected} does not have the declared shape: ${found.slice(0, 5).join('; ')}`);

  const document = readGrounding(pack);
  if (document === null || markedAt(path.join(pack, BUILD_MARKER)) !== null) {
    throw new Refusal('pack-unsealed',
      `${pack} ${document === null ? `holds no ${GROUNDING_FILE}` : 'has a build under way that was never sealed'}, so there is no sealed pack to add a reference to. Nothing was written and the input file is kept; build the pack and seal it, which records its references, then add this one if the build did not cover it.`);
  }
  const recorded = referencesOf(document);
  if (!isSlug(added.slug)) throw new MalformedReference(`${expected} names the slug ${JSON.stringify(added.slug)}, which is not a slug (lowercase letters and digits joined by single hyphens)`);
  if (recorded.some(each => each.slug === added.slug)) {
    throw new MalformedReference(`${expected} names the slug "${added.slug}", which the pack already records: a reference the pack holds is drawn again only by --ground, so name this page otherwise or refresh it there`);
  }
  if (!fs.statSync(referencePage(pack, added.slug), { throwIfNoEntry: false })?.isFile()) {
    throw new MalformedReference(`${expected} names "${added.slug}", and the pack holds no reference/${added.slug}.html: write the page first`);
  }
  if (added.sources.length === 0) throw new MalformedReference(`${expected} names no source: a reference page is drawn from the files that produce its screen`);

  const sources = [...document.sources];
  const backing = [];
  for (const given of added.sources) {
    const rel = inside(given);
    if (rel === null) throw new MalformedReference(`${expected} names ${given}, which is not a path inside the project root`);
    const known = sources.find(each => each.path === rel);
    const now = hashSource(root, known ?? { path: rel, kind: 'screen' });
    if (known === undefined) {
      if (now === null) {
        throw new Refusal('source-missing',
          `${rel} is not a file under ${root}. Nothing was written and the input file is kept; correct the path (relative to ${root}) or drop the entry, and run ground-add again.`);
      }
      sources.push({ path: rel, hash: now.hash, kind: 'screen' });
    } else if (now === null || now.hash !== known.hash) {
      throw new Refusal('source-changed',
        `${rel} is a source the pack already records, and it has changed since the pack was sealed, so the pack is stale for the screen this page pictures. Nothing was written and the input file is kept; the screen is drawn without its reference this turn: run ${commandPrefix()}mockup-studio --ground, which checks or redraws the pack, then add the page on a later turn.`);
    }
    if (!backing.includes(rel)) backing.push(rel);
  }

  const references = [...recorded, { slug: added.slug, title: added.title, sources: backing }];
  const digest = digestOf({ schema: document.schema_version, sources, images: document.images, pack });
  const { digest: _sealed, references: _recorded, ...kept } = document;
  try {
    ignoreScratch(pack, [REFERENCE_INPUT]);
    put(path.join(pack, GROUNDING_FILE), json({ ...kept, sources, references, digest }));
  } catch (err) {
    if (err instanceof Refusal && err.code === 'folder-unwritable') {
      throw new Refusal('folder-unwritable', `${err.message.replace(/^[a-z-]+: /, '')}. The reference was not recorded and the input file is kept; make the pack folder writable and run ground-add again.`);
    }
    throw err;
  }
  consume(file);
  return { ok: true, digest, reference: added.slug, references: references.length, sources: sources.length };
}

/**
 * Keep the build's scratch out of git: `<pack>/.gitignore` lists the marker and
 * the seal's input, which a failed or abandoned build leaves behind. Lines the
 * project added are kept; missing ones are appended.
 */
function ignoreScratch(pack, names = PACK_IGNORED) {
  const file = path.join(pack, PACK_IGNORE);
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Refusal('folder-unwritable', `${file} could not be read: ${err.message}`);
  }
  const have = new Set(text.split(/\r?\n/).map(line => line.trim()));
  const missing = names.filter(name => !have.has(name));
  if (!missing.length) return;
  put(file, `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${missing.join('\n')}\n`);
}

/** When `ground-clear` started this build, by the marker's own time, or null when there is no marker. */
function markedAt(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/** The base commit a run's state records, or null; `--state` that cannot be read is `base-unknown`. */
function runBase(file) {
  let doc;
  try {
    doc = parseState(fs.readFileSync(path.resolve(file), 'utf8'));
  } catch (err) {
    throw new Refusal('base-unknown',
      `${path.resolve(file)} could not be read as a run's state (${err.message}). Nothing was written; pass the run's own orchestrator-state.yml as --state.`);
  }
  const recorded = doc?.task?.base_commit;
  if (recorded === undefined || recorded === null) return null;
  if (typeof recorded?.sha !== 'string' || recorded.sha === '') {
    throw new Refusal('base-unknown',
      `${path.resolve(file)} records a task.base_commit with no commit id. Nothing was written; the run cannot tell which sources it changed.`);
  }
  return recorded.sha;
}

function groundStatus(flags) {
  const { pack, root } = groundDirs(flags);
  const base = flags.state === undefined ? undefined : runBase(flags.state);
  const names = existingOf(flags);
  const { document, moved: { changed, gone }, plan } = planFor(flags, pack, root);
  const since = document === null || !base ? [] : touchedSince(root, document, base);
  const run = base === undefined ? {} : { base, touched: since };
  if (document === null) {
    return {
      ok: true, status: 'missing', pack, digest: null, schema_version: null,
      plugin_schema_version: GROUNDING_SCHEMA_VERSION, reasons: [], changed: [], gone: [], references: [],
      ...(names === null ? {} : { existing: { matched: [], unmatched: names, stale: false, sources: [], stale_pages: [] } }), ...run, plan,
    };
  }
  const reasons = [];
  if (changed.length) reasons.push('source-changed');
  if (gone.length) reasons.push('source-gone');
  if (document.schema_version < GROUNDING_SCHEMA_VERSION) reasons.push('schema-older');
  if (document.schema_version > GROUNDING_SCHEMA_VERSION) reasons.push('schema-newer');
  if (frameStaleOf(document).length) reasons.push('frame-stale');
  if (holdsStalePages(document)) reasons.push('page-stale');
  const stale = reasons.some(reason => reason !== 'schema-newer');
  return {
    ok: true,
    status: stale ? 'stale' : 'fresh',
    pack,
    digest: document.digest,
    schema_version: document.schema_version,
    plugin_schema_version: GROUNDING_SCHEMA_VERSION,
    reasons,
    changed,
    gone,
    references: referenceStates(document, { changed, gone }),
    ...(names === null ? {} : { existing: existingScreens(document, { changed, gone }, reasons, names) }),
    ...run,
    plan,
  };
}

/** The words for each reason a rebuild is full, in the question `ground-ask` prints. */
const FULL_WORDS = {
  'pack-missing': 'there is no pack yet',
  'pack-malformed': 'its grounding.json cannot be read',
  'build-unfinished': 'an earlier rebuild was started and never finished',
  asked: 'you asked for all of it',
  'tokens-changed': 'the design tokens changed',
  'shell-changed': 'the app shell changed',
  'schema-older': 'it was built by an older version of the plugin',
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The question a person running `--ground` is asked before a full rebuild of
 * a pack that is there, as the host's question tool takes it, built by the
 * engine's own form builders so the session passes it as printed. It offers to
 * redraw everything, to leave the pack as it is, and — when the rebuild is
 * full only because `--all` asked for it and some pages are stale or missing
 * — to draw only what changed, which is then recommended. Writes nothing.
 */
function groundAsk(flags) {
  const { pack, root } = groundDirs(flags);
  const { plan, document, moved } = planFor(flags, pack, root, { malformedFull: true });
  if (!plan.asks) throw new Refusal('ground-no-question', SCRIPT_VERBS['ground-ask'].refusals['ground-no-question'].replace('<kind>', plan.kind));
  const pages = plan.redraw.length + plan.add.length;
  const groups = plan.groups.length;
  const onlyAsked = plan.why.length === 1 && plan.why[0] === 'asked';
  const instead = onlyAsked ? planFor({ ...flags, all: undefined }, pack, root).plan : null;
  // The pack-wide sources that changed or went: what made the rebuild full.
  const kinds = new Map((document?.sources ?? []).map(each => [each.path, each.kind]));
  const changed = [...moved.changed, ...moved.gone].filter(source => PACK_WIDE_KINDS.includes(kinds.get(source)));
  const named = changed.length ? ` (${changed.slice(0, 3).join(', ')}${changed.length > 3 ? ', …' : ''})` : '';
  const options = [];
  let question;
  if (plan.frame_check) {
    // The rebuild is full only if the frame drawn again differs: the person
    // picks, before anything is drawn, what a difference is to cost.
    const differs = plan.if_frame_differs;
    const own = plan.redraw.length + plan.add.length;
    question = [
      `The design tokens or the app shell changed${named}. The tokens and shell are drawn again first and compared with the sealed ones.`,
      `If they differ, redraw all ${plural(differs.pages, 'reference page')} too (${plural(differs.agents, 'more drawing agent')}, at most ${MAX_DRAWERS} at once)?`,
    ].join(' ');
    options.push({ id: 'check', label: 'Every page if the frame differs', description: `Redraw all ${plural(differs.pages, 'page')} when the tokens or shell differ, only the ${plural(own, 'stale page')} when they match`, recommended: true });
    options.push({ id: 'narrow', label: 'Only the stale pages', description: `Redraw the frame and ${plural(own, 'stale page')}; when the frame differs, the other pages stay marked stale for a later --ground`, recommended: false });
  } else {
    const reasons = plan.why.map(reason => FULL_WORDS[reason]).join(', and ');
    question = [
      `Redraw the whole grounding pack? ${reasons.charAt(0).toUpperCase()}${reasons.slice(1)}${named}.`,
      `A full rebuild draws the tokens, shell and strings, then ${plural(pages, 'reference page')}: ${plural(groups + 1, 'drawing agent')}, at most ${MAX_DRAWERS} at once.`,
    ].join(' ');
  }
  if (instead && instead.kind !== 'none') {
    const parts = [
      instead.redraw.length ? `redraw ${plural(instead.redraw.length, 'stale page')}` : '',
      instead.add.length ? `add ${plural(instead.add.length, 'page')}` : '',
      instead.strings ? 'redraw the strings' : '',
    ].filter(Boolean).join(', ');
    options.push({ id: 'changed', label: 'Only what changed', description: `${parts.charAt(0).toUpperCase()}${parts.slice(1)}; the other ${plural(instead.kept, 'page')} stay as sealed`, recommended: true });
  }
  if (!plan.frame_check) options.push({ id: 'all', label: 'Redraw everything', description: `Every page, the tokens, the shell and the strings drawn again from the sources`, recommended: options.length === 0 });
  options.push({
    id: 'leave',
    label: 'Leave the pack as it is',
    description: onlyAsked ? 'Nothing is drawn; the pack stays as sealed' : 'Nothing is drawn; mockups keep the look the pack recorded until it is redrawn',
    recommended: false,
  });
  const header = 'Grounding';
  const titled = options.map(option => ({ ...option, label: `${option.label} — ${option.description.charAt(0).toLowerCase()}${option.description.slice(1)}` }));
  let call;
  if (SHIPPED_HOST === 'codex') call = codexGateForm({ question, header, options: titled }).call;
  else if (SHIPPED_HOST === 'agy') call = agyGateForm({ question, options: titled }).call;
  else if (SHIPPED_HOST === 'opencode') call = opencodeGateForm({ question, header, options: titled }).call;
  else if (SHIPPED_HOST === 'copilot') call = formOf({ question, header, options: titled.map(option => ({ ...option, label: markedLabel(option.label, option.recommended) })) });
  else call = callOf({ question, header, options: options.map(option => ({ ...option, label: markedLabel(option.label, option.recommended) })) });
  return { printed: printedAsk(askText(call), SHIPPED_HOST) };
}

/**
 * The existing screens a turn changes, against the pack: which have a
 * reference, which have none, and whether the pack is stale for them.
 */
function existingScreens(document, moved, reasons, names) {
  const { matched, unmatched } = matchReferences(document, names);
  const sources = names.length ? staleFor(document, moved, matched.map(each => each.reference)) : [];
  const underOld = new Set(frameStaleOf(document));
  const frameStale = matched.some(each => underOld.has(each.reference));
  const stalePages = new Set(referenceStates(document, moved).filter(each => each.stale).map(each => each.slug));
  return {
    matched, unmatched, stale: sources.length > 0 || frameStale || (names.length > 0 && reasons.includes('schema-older')), sources,
    stale_pages: [...new Set(matched.map(each => each.reference))].filter(slug => stalePages.has(slug)),
  };
}

// ---------------------------------------------------------------- the check before a redraw

/** A refusal text of `SCRIPT_VERBS[verb]`, its placeholders filled. */
const refusalText = (verb, code, fill) => Object.entries(fill).reduce((message, [key, value]) => message.replaceAll(`<${key}>`, value), SCRIPT_VERBS[verb].refusals[code]);

/** The sealed pack, refused `pack-unsealed` when it has no `grounding.json` or a build is under way. */
function sealedPack(verb, pack) {
  const document = readGrounding(pack);
  if (document === null || markedAt(path.join(pack, BUILD_MARKER)) !== null) {
    throw new Refusal('pack-unsealed', refusalText(verb, 'pack-unsealed', {
      pack, why: document === null ? `holds no ${GROUNDING_FILE}` : 'has a build under way that was never sealed',
    }));
  }
  return document;
}

/** Remove the check's scratch: the diffs, what they were taken against, and the answers. */
function clearCheck(pack, then) {
  try {
    for (const rel of [DIFFS_DIR, DIFF_CHECK, CHECKS_DIR]) fs.rmSync(path.join(pack, rel), { recursive: true, force: true });
  } catch (err) {
    throw new Refusal('folder-unwritable', `${pack} could not be cleared of the check's files (${err.message}). ${then}`);
  }
}

/** Text bytes as `contentHash` reads them: CRLF as LF. */
const asText = bytes => Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');

/**
 * The diff of one source between its sealed content and the file now, its
 * headers naming the source's path: `{diff}`, or `{why}` when it cannot be
 * shown as text (`binary`, `no-old-content`). Both sides are written under
 * `work` and compared by git with no index, so no repository is needed for
 * the comparison itself.
 */
function sourceDiff(root, work, at, source) {
  const before = oldContent(root, source.sealed);
  if (before === null) return { why: 'no-old-content' };
  let now;
  try {
    now = fs.readFileSync(path.join(root, source.path));
  } catch {
    return { why: 'no-old-content' };
  }
  if (before.includes(0) || now.includes(0)) return { why: 'binary' };
  const names = [`${at}-old`, `${at}-new`];
  fs.writeFileSync(path.join(work, names[0]), asText(before));
  fs.writeFileSync(path.join(work, names[1]), asText(now));
  const out = startProgram('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '-U3', '--src-prefix=a/', '--dst-prefix=b/', '--', names[0], names[1]],
    { cwd: work, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (out.error || (out.status !== 0 && out.status !== 1)) return { why: 'no-old-content' };
  if (/^Binary files /m.test(out.stdout)) return { why: 'binary' };
  const lines = out.stdout.split('\n');
  const named = lines.map(line => {
    if (line === `diff --git a/${names[0]} b/${names[1]}`) return `diff --git a/${source.path} b/${source.path}`;
    if (line === `--- a/${names[0]}`) return `--- a/${source.path}`;
    if (line === `+++ b/${names[1]}`) return `+++ b/${source.path}`;
    return line;
  });
  return { diff: named.join('\n') };
}

/**
 * Take the diffs a check before a redraw reads. Every stale page whose change
 * is its own screen sources alone (`checkablePages`; only those `--existing`
 * names, when given) gets `<pack>/.diffs/<slug>.diff`, the diff of each of
 * those sources between the content it was sealed with, which git holds, and
 * the file now; `.diff-check.json` records which hashes each diff was taken
 * between, which `ground-reseal` holds the answers to. A page whose diff
 * cannot be taken, or runs over `DIFF_LINE_CAP` lines, is left unchecked with
 * its reason and is drawn again as before. The pages are split into groups,
 * one checking agent each, at most `MAX_DRAWERS`. Any check left from an
 * earlier call is removed first; with no page to check, nothing is written.
 */
function groundDiff(flags) {
  const { pack, root } = groundDirs(flags);
  const document = sealedPack('ground-diff', pack);
  const then = 'Nothing was decided; make the pack folder writable and run ground-diff again.';
  clearCheck(pack, then);
  const { checkable, unchecked } = checkablePages(document, root, compare(root, document), existingOf(flags));
  const work = path.join(pack, DIFFS_DIR, '.work');
  const pages = [];
  const taken = [];
  try {
    if (checkable.length) fs.mkdirSync(work, { recursive: true });
    for (const page of checkable) {
      const parts = [];
      let why = null;
      for (const [at, source] of page.sources.entries()) {
        const one = sourceDiff(root, work, at, source);
        if (one.why) {
          why = one.why;
          break;
        }
        parts.push(one.diff.replace(/\n*$/, '\n'));
      }
      const text = why === null ? parts.join('') : '';
      const lines = text === '' ? 0 : text.split('\n').length - 1;
      if (why === null && lines > DIFF_LINE_CAP) why = 'too-large';
      if (why !== null) {
        unchecked.push({ slug: page.slug, why });
        continue;
      }
      const diff = path.join(pack, DIFFS_DIR, `${page.slug}.diff`);
      put(diff, text);
      pages.push({ slug: page.slug, title: page.title, page: referencePage(pack, page.slug), diff, lines });
      taken.push({ slug: page.slug, sources: page.sources });
    }
    fs.rmSync(work, { recursive: true, force: true });
    if (pages.length) {
      ignoreScratch(pack, CHECK_IGNORED);
      put(path.join(pack, DIFF_CHECK), json({ at: stamp(), pages: taken }));
    } else {
      fs.rmSync(path.join(pack, DIFFS_DIR), { recursive: true, force: true });
    }
  } catch (err) {
    const why = err instanceof Refusal ? err.message.replace(/^[a-z-]+: /, '') : err.message;
    throw new Refusal('folder-unwritable', `${why}. ${then}`);
  }
  const order = new Map(referencesOf(document).map((each, at) => [each.slug, at]));
  unchecked.sort((a, b) => order.get(a.slug) - order.get(b.slug));
  const groups = groupUnits(pages.map((page, order) => ({ page: page.slug, weight: Math.max(1, page.lines), order })))
    .map((units, at) => ({ id: `check-${at + 1}`, pages: units.map(unit => unit.page) }));
  return { ok: true, pages, unchecked, groups, agents: groups.length };
}

/** A check's file that `ground-reseal` cannot read. */
class MalformedAnswers extends Refusal {
  constructor(message) {
    super('check-answers-malformed', message);
  }
}

/** One of the check's files read and held to its shape, or `check-answers-malformed` naming it. */
function readCheckFile(file, name, shape, hint = '') {
  const Usage = class extends MalformedAnswers {
    constructor(why) {
      const own = why.startsWith(`${file} `) ? `it ${why.slice(file.length + 1)}` : why;
      super(refusalText('ground-reseal', 'check-answers-malformed', { file, why: `${own}${hint}` }));
    }
  };
  try {
    return readBuildInput({ file, name, shape }, Usage).document;
  } catch (err) {
    if (err instanceof MalformedAnswers || !(err instanceof Refusal)) throw err;
    throw new Usage(err.message.replace(/^[a-z-]+: /, ''));
  }
}

/**
 * Re-seal the pages a check found their change does not show on. It reads
 * `.diff-check.json` and every `.checks/<group>.json`: a page answered
 * `visible: false` has the sources its diff showed hashed again, so it reads
 * fresh with no redraw; a page answered visible, or not answered at all, is
 * left stale for `--ground` to draw. A source taken again that another page
 * lists marks that page behind it (`reseal`). Every source of a re-sealed page
 * must still read as its diff was taken, both the sealed hash and the hash
 * now, or the answers are refused `diff-outdated`. The record is a `reseal`
 * `last_build`, merged with one already there, and the check's files are
 * deleted.
 */
function groundReseal(flags) {
  const { pack, root } = groundDirs(flags);
  const document = sealedPack('ground-reseal', pack);
  const checkFile = path.join(pack, DIFF_CHECK);
  if (!fs.lstatSync(checkFile, { throwIfNoEntry: false })) {
    throw new Refusal('check-file-missing', refusalText('ground-reseal', 'check-file-missing', { file: checkFile }));
  }
  const check = readCheckFile(checkFile, DIFF_CHECK, DIFF_CHECK_FILE);
  const checked = new Map(check.pages.map(each => [each.slug, each]));
  const answersDir = path.join(pack, CHECKS_DIR);
  let names = [];
  try {
    if (fs.lstatSync(answersDir).isDirectory()) names = fs.readdirSync(answersDir).filter(name => name.endsWith('.json')).sort();
  } catch (err) {
    if (err.code !== 'ENOENT') throw new MalformedAnswers(refusalText('ground-reseal', 'check-answers-malformed', { file: answersDir, why: `it could not be read (${err.message})` }));
  }
  const visible = new Map();
  for (const name of names) {
    const file = path.join(answersDir, name);
    const answers = readCheckFile(file, `${CHECKS_DIR}/${name}`, CHECK_ANSWERS_FILE, `. ${CHECK_ANSWERS_SHAPE}`);
    for (const answer of answers.pages) {
      if (!checked.has(answer.slug)) {
        throw new MalformedAnswers(refusalText('ground-reseal', 'check-answers-malformed', {
          file, why: `it answers for "${answer.slug}", a page ground-diff did not take a diff for (it took ${[...checked.keys()].join(', ') || 'none'}). ${CHECK_ANSWERS_SHAPE}`,
        }));
      }
      // Two answers for one page: visible wins, since a redraw is the safe side.
      visible.set(answer.slug, (visible.get(answer.slug) ?? false) || answer.visible);
    }
  }
  const hidden = check.pages.filter(each => visible.get(each.slug) === false);
  const sealedOf = new Map(document.sources.map(each => [each.path, each]));
  const outdated = new Set();
  for (const page of hidden) {
    const reference = referencesOf(document).find(each => each.slug === page.slug);
    if (reference === undefined) {
      for (const source of page.sources) outdated.add(source.path);
      continue;
    }
    for (const source of page.sources) {
      const recorded = sealedOf.get(source.path);
      const now = recorded === undefined ? null : hashSource(root, recorded);
      if (recorded?.hash !== source.sealed || now?.hash !== source.now) outdated.add(source.path);
    }
  }
  if (outdated.size) throw new Refusal('diff-outdated', refusalText('ground-reseal', 'diff-outdated', { sources: [...outdated].join(', ') }));

  const answerFiles = names.map(name => path.join(answersDir, name));
  const done = () => {
    clearCheck(pack, 'The pack is as the re-seal left it; delete the check\'s files from the pack folder by hand and never commit them.');
  };
  if (!hidden.length) {
    for (const file of [checkFile, ...answerFiles]) consume(file);
    done();
    return { ok: true, digest: document.digest, resealed: [], still_stale: staleSlugs(root, document) };
  }
  const resealed = hidden.map(each => ({ slug: each.slug, sources: each.sources.map(source => source.path) }));
  const { sources, references } = reseal(document, root, resealed);
  const digest = digestOf({ schema: document.schema_version, sources, images: document.images, pack });
  const earlier = document.last_build?.kind === 'reseal' ? document.last_build.resealed ?? [] : [];
  const merged = [...earlier.map(each => ({ slug: each.slug, sources: [...each.sources] }))];
  for (const each of resealed) {
    const there = merged.find(other => other.slug === each.slug);
    if (there) there.sources = [...new Set([...there.sources, ...each.sources])];
    else merged.push(each);
  }
  const lastBuild = {
    at: stamp(),
    kind: 'reseal',
    why: [],
    redrawn: [],
    added: [],
    dropped: [],
    strings: false,
    kept: references.length - resealed.length,
    resealed: merged,
  };
  const { digest: _old, last_build: _last, references: _references, sources: _sources, ...kept } = document;
  const grounding = { ...kept, sources, references, last_build: lastBuild, digest };
  try {
    put(path.join(pack, GROUNDING_FILE), json(grounding));
  } catch (err) {
    if (err instanceof Refusal && err.code === 'folder-unwritable') {
      throw new Refusal('folder-unwritable', `${err.message.replace(/^[a-z-]+: /, '')}. Nothing was written and the check's files are kept; make the pack folder writable and run ground-reseal again.`);
    }
    throw err;
  }
  for (const file of [checkFile, ...answerFiles]) consume(file);
  done();
  return { ok: true, digest, resealed, still_stale: staleSlugs(root, grounding) };
}

/** The slugs of the references stale against the project now. */
const staleSlugs = (root, document) => referenceStates(document, compare(root, document)).filter(each => each.stale).map(each => each.slug);

// ---------------------------------------------------------------- capture

/**
 * The pictures of one published html version, with exactly one of `--plan`
 * and `--check` (`lib/captures.mjs`). The switches that belong to one call
 * only are usage errors with the other.
 */
async function capture(flags) {
  if (Boolean(flags.plan) === Boolean(flags.check)) throw new UsageError('capture takes exactly one of --plan and --check');
  if (flags.retake && (!flags.plan || flags.screens === undefined)) throw new UsageError('--retake goes with --plan and --screens only');
  if (flags['no-browser-tool'] && !flags.check) throw new UsageError('--no-browser-tool goes with --check only');
  if (flags['browser-refused'] && !flags.check) throw new UsageError('--browser-refused goes with --check only');
  if (flags['browser-refused'] && flags['no-browser-tool']) throw new UsageError('--browser-refused and --no-browser-tool say different things; give one');
  const where = layout(flags['task-path'], relativeInside(flags.subdir ?? DEFAULT_SUBDIR, 'subdir'));
  const options = { version: flags.version, screens: flags.screens };
  if (flags.plan) return planCaptures(where, { ...options, retake: Boolean(flags.retake) });
  // The session's word that it has no browser tool is held to the probe `begin` reports; without the switch nothing is probed.
  const noBrowserTool = Boolean(flags['no-browser-tool']);
  return checkCaptures(where, { ...options, noBrowserTool, browserRefused: Boolean(flags['browser-refused']), shellBrowser: noBrowserTool ? await shellBrowser() : null });
}

// ---------------------------------------------------------------- shell

/**
 * The viewer for a mockups folder some turn has published into: its data and
 * then its shell, under the folder's lock, and nothing else. A missing index
 * would read as an empty list, so it is checked first.
 */
function shell(flags) {
  const where = layout(flags['task-path'], relativeInside(flags.subdir ?? DEFAULT_SUBDIR, 'subdir'));
  if (!fs.statSync(where.index, { throwIfNoEntry: false })?.isFile()) {
    throw new Refusal('shell-folder-unknown', SCRIPT_VERBS.shell.refusals['shell-folder-unknown'].replace('<folder>', where.root));
  }
  const release = lockFolder(where, {
    held: 'Nothing was written; run shell again in a moment (a lock older than a minute is a crashed turn\'s leftover and is reclaimed).',
    unwritable: 'Nothing was written; make the folder writable and run shell again.',
  });
  try {
    const written = writeViewer(flags, where);
    return { ok: true, root: where.root, shell: written.shell, data: written.data, latest: written.data_value.latest, versions: written.data_value.versions.length };
  } finally {
    release();
  }
}

// ---------------------------------------------------------------- main

async function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`turn: ${error.message}\nusage: node turn.mjs begin|finish|capture|shell --task-path=<dir> | ground-clear|ground-frame|ground-seal|ground-add|ground-status|ground-ask|ground-diff|ground-reseal --pack=<dir> [flags]\n`);
    return EXIT.INTERNAL;
  }
  try {
    const handlers = {
      begin, finish, 'ground-clear': groundClear, 'ground-frame': groundFrame, 'ground-seal': groundSeal, 'ground-add': groundAdd,
      'ground-status': groundStatus, 'ground-ask': groundAsk, 'ground-diff': groundDiff, 'ground-reseal': groundReseal, capture, shell,
    };
    const result = await handlers[parsed.verb](parsed.flags);
    // `ground-ask` prints the question tool's call as it is passed on, not a result.
    process.stdout.write(parsed.verb === 'ground-ask' ? result.printed : json(result));
    if (parsed.verb === 'finish') openGallery(parsed.flags, result);
    return EXIT.OK;
  } catch (error) {
    if (error instanceof Refusal) {
      const message = error.message.replace(/^[a-z-]+: /, '');
      process.stdout.write(json({ ok: false, code: error.code, message }));
      return EXIT.REFUSED;
    }
    if (error instanceof UsageError) {
      process.stderr.write(`turn: ${error.message}\n`);
      return EXIT.INTERNAL;
    }
    process.stderr.write(`turn: ${error.stack ?? error.message}\n`);
    return EXIT.INTERNAL;
  }
}

process.exitCode = await main();
