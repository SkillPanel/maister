# The helpers every host build shares, sourced by platforms/<host>/build.sh and
# never run on its own. A build sets ROOT (the repository), CORE (the plugin
# source), OUT_ARG (the --out argument), BASELINE and REQUIRE_BASELINE before it
# calls them; resolve_output sets OUT and CORE_REAL, take_baseline sets
# PREVIOUS_INTERFACE.

# Cross-platform sed in-place (macOS needs '' arg, Linux doesn't)
if [[ "$OSTYPE" == "darwin"* ]]; then SED_INPLACE=(sed -i ''); else SED_INPLACE=(sed -i); fi
sedi() {
  "${SED_INPLACE[@]}" "$@"
}

# sedi over every *.md file under the folders before `--`, with the sed
# arguments after it. One sed takes many files: a process per file is most of
# what a build costs on Windows, where starting one is slow.
#   sedi_md DIR... -- SED_ARG...
sedi_md() {
  local dirs=()
  while [ "$1" != -- ]; do dirs+=("$1"); shift; done
  shift
  find "${dirs[@]}" -name "*.md" -exec "${SED_INPLACE[@]}" "$@" {} +
}

# The output folder, resolved against the current directory with its symlinks
# followed, so the guards below compare real paths. A drive-letter path is
# absolute too: Git Bash on Windows is handed C:/... forms.
resolve_output() {
  case "$OUT_ARG" in
    /*|[A-Za-z]:[/\\]*) ;;
    *) OUT_ARG="$PWD/$OUT_ARG" ;;
  esac
  if [ -d "$OUT_ARG" ]; then
    OUT="$(cd "$OUT_ARG" && pwd -P)"
  else
    mkdir -p "$(dirname "$OUT_ARG")"
    OUT="$(cd "$(dirname "$OUT_ARG")" && pwd -P)/$(basename "$OUT_ARG")"
  fi
  CORE_REAL="$(cd "$CORE" && pwd -P)"
}

# The build starts by deleting its output folder, and that folder is an
# argument, so it only ever replaces one that looks like a build: never the
# plugin source, a folder inside it or one holding it (the repository, plugins/,
# /), and never an existing folder with something in it but this host's plugin
# manifest, the one path given ($1, relative to the build). Both are decided
# before anything is deleted.
guard_output() {
  local manifest="$1"
  case "${OUT%/}/" in
    "$CORE_REAL/"*)
      echo "build: $OUT is or sits in the plugin source $CORE_REAL; refusing to replace it" >&2
      exit 2 ;;
  esac
  case "$CORE_REAL/" in
    "${OUT%/}/"*)
      echo "build: $OUT holds the plugin source $CORE_REAL; refusing to replace it" >&2
      exit 2 ;;
  esac
  if [ -e "$OUT" ] && [ ! -d "$OUT" ]; then
    echo "build: $OUT is a file, not a build folder; refusing to replace it" >&2
    exit 2
  fi
  if [ -d "$OUT" ] && [ -n "$(ls -A "$OUT")" ] && [ ! -f "$OUT/$manifest" ]; then
    echo "build: $OUT is not empty and holds no $manifest; refusing to replace a folder that is not a build" >&2
    exit 2
  fi
}

# The build's interface file is versioned against the one it replaces (see
# regenerate_interface): the file --baseline names, else the one in the output
# folder. It is decided, and kept aside, before the tree is rebuilt, so a
# refusal here deletes nothing and a baseline inside the output folder outlives
# that folder's removal. A published build must never fall back to 1.0 without
# a word, so an explicit baseline has to be an interface file, and
# --require-baseline refuses to build without one.
is_interface() {
  node -e 'try { const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).interface_version; process.exit(typeof v === "string" && /^\d+\.\d+$/.test(v) ? 0 : 1); } catch { process.exit(1); }' "$1"
}
take_baseline() {
  PREVIOUS_INTERFACE="$(mktemp)"
  trap 'rm -f "$PREVIOUS_INTERFACE"' EXIT
  if [ -n "$BASELINE" ]; then
    if ! is_interface "$BASELINE"; then
      echo "build: $BASELINE is not an interface file; refusing to version against it" >&2
      exit 1
    fi
    cp "$BASELINE" "$PREVIOUS_INTERFACE"
  elif [ -f "$OUT/interface.json" ] && { [ "$REQUIRE_BASELINE" = 0 ] || is_interface "$OUT/interface.json"; }; then
    cp "$OUT/interface.json" "$PREVIOUS_INTERFACE"
  elif [ "$REQUIRE_BASELINE" = 1 ]; then
    echo "build: no interface baseline; refusing to version the interface file from 1.0 (give --baseline FILE)" >&2
    exit 1
  fi
}

# A rewrite that marks what it has rewritten with a placeholder ($1) would turn
# a source file already holding it into the wrong text, so such a source is
# refused before the copy.
refuse_placeholder() {
  if grep -rl --include='*.md' "$1" "$CORE" >&2; then
    echo "build: the source files above hold the placeholder $1, which the prefix rewrite uses" >&2
    exit 1
  fi
}

# A Windows checkout hands the markdown over with CRLF line ends: .gitattributes
# forces LF only on the scripts and data files. Several rewrites are anchored
# at a line's end and one spans a line break, so every copied *.md under $1
# holding a carriage return is rewritten without them. Node reads the bytes,
# not grep, sed or tr: Git for Windows' grep, sed and awk read in text mode,
# where a carriage return never reaches the pattern, so a search for one finds
# nothing there. A file holding none is not written.
strip_crlf() {
  node - "$1" <<'JS'
const fs = require('fs');
const path = require('path');
const markdown = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.isFile() && entry.name.endsWith('.md') ? [full] : [];
});
for (const file of markdown(process.argv[2])) {
  const bytes = fs.readFileSync(file);
  if (bytes.includes(13)) fs.writeFileSync(file, bytes.filter(byte => byte !== 13));
}
JS
}

# Plan without a plan-mode tool. quick-plan and quick-bugfix enter Claude Code's
# plan mode with EnterPlanMode and leave it with ExitPlanMode; a host with
# neither gets the passages rewritten into what to do there: draft the plan
# without editing, ask for approval with the question tool ($2), then
# implement. $3, when given, is the host's sentence about a session the user
# started in its own plan mode; $4 names the host in the refusal. Any spelling
# that survives under the build folder ($1) stops the build.
rewrite_plan_mode() {
  local out="$1" tool="$2" own="${3:+ $3}" host="$4"
  local plan="2. **Plan without editing** — This host has no plan-mode tool for you to enter. Explore the codebase, design the approach and write the plan without creating, editing or deleting any project file and without running a command that changes one. Then present the plan and ask for approval with \`$tool\`; implement only after it is approved.$own"
  local fix="**Draft the fix plan without creating, editing or deleting any project file, then present it and ask for approval with \`$tool\`; write the test and the fix only after it is approved.** This host has no plan-mode tool for you to enter.$own"
  sedi \
    -e "s|^2\\. \\*\\*Enter plan mode\\*\\* .*\$|$plan|" \
    -e 's|Do not call `ExitPlanMode` until the plan|Do not ask for approval until the plan|' \
    "$out/skills/quick-plan/SKILL.md"
  sedi \
    -e 's|^### Step 4: Enter Planning Mode$|### Step 4: Plan the Fix|' \
    -e "s|^\\*\\*Use the \`EnterPlanMode\` tool to present the fix plan for user approval\\.\\*\\*\$|$fix|" \
    -e 's|^\*\*Plan file content:\*\*$|**Plan content:**|' \
    -e 's|^### ExitPlanMode Gate: Mandatory Sections$|### Approval Gate: Mandatory Sections|' \
    -e 's|Do NOT call `ExitPlanMode` until the plan file contains|Do NOT ask for approval until the plan contains|' \
    -e 's|add it before calling ExitPlanMode\.|add it before asking for approval.|' \
    "$out/skills/quick-bugfix/SKILL.md"
  if grep -rlE 'EnterPlanMode|ExitPlanMode' "$out" >&2; then
    echo "build: a Claude Code plan-mode tool survives in the files above; $host has none" >&2
    exit 1
  fi
}

# Render the question picker for a tool without option previews.
#    The source is written for the rich picker: option previews, and an ask
#    whose fields the tool takes by name. A host whose question tool shows no
#    previews asks for the gate brief in its plain profile, and the source's
#    two kinds of marked passage are resolved — a rich-only passage is dropped,
#    a plain-only one is uncommented:
#      <!-- rich-picker -->            <!-- plain-picker
#      … Claude Code only …            … tools without previews …
#      <!-- /rich-picker -->           -->
#    Each marker sits on a line of its own. Every *.md file under the paths
#    given is rendered, many to one awk: a file's kept lines are written back
#    once it was read whole, when the next one opens or the input ends.
render_plain_picker() {
  find "$@" -name "*.md" -exec awk '
    function flush() { if (file != "") { printf "%s", text > file; close(file) } text = "" }
    FNR == 1 { flush(); file = FILENAME; rich = plain = 0 }
    END { flush() }
    /^[[:space:]]*<!-- rich-picker -->[[:space:]]*$/  { rich = 1; next }
    /^[[:space:]]*<!-- \/rich-picker -->[[:space:]]*$/ { rich = 0; next }
    rich { next }
    /^[[:space:]]*<!-- plain-picker[[:space:]]*$/ { plain = 1; next }
    plain && /^[[:space:]]*-->[[:space:]]*$/ { plain = 0; next }
    { text = text $0 "\n" }
  ' {} +
  sedi_md "$@" -- 's/--picker=rich/--picker=plain/g'
}

# Render the passages marked for one host ($1) in every *.md file under the
# paths after it, the way render_plain_picker takes them.
#    Where the hosts are told different things — what two calls may share a
#    message, how a question is asked — the source holds each, marked, one
#    marker to a line:
#      <!-- claude-code -->     <!-- copilot          <!-- codex          <!-- agy
#      … Claude Code only …     … Copilot only …      … Codex only …      … agy only …
#      <!-- /claude-code -->    -->                   -->                 -->
#    A Claude Code passage is dropped with its markers; the named host's is
#    uncommented, its text already through the build's substitutions; every
#    other host's comment is dropped whole. Host and picker passages never nest
#    (make validate refuses it), so each kind is resolved on its own.
render_host_passages() {
  local host="$1"
  shift
  find "$@" -name "*.md" -exec awk -v host="$host" '
    function flush() { if (file != "") { printf "%s", text > file; close(file) } text = "" }
    FNR == 1 { flush(); file = FILENAME; claude = open = 0 }
    END { flush() }
    /^[[:space:]]*<!-- claude-code -->[[:space:]]*$/  { claude = 1; next }
    /^[[:space:]]*<!-- \/claude-code -->[[:space:]]*$/ { claude = 0; next }
    claude { next }
    /^[[:space:]]*<!-- (copilot|codex|agy|opencode)[[:space:]]*$/ { open = 1; kept = ($0 ~ ("<!-- " host "[[:space:]]*$")); next }
    open && /^[[:space:]]*-->[[:space:]]*$/ { open = 0; next }
    open && !kept { next }
    { text = text $0 "\n" }
  ' {} +
}

# The shared write primitives, the state reader and the spelling of a path in a
# printed command are plugin-root libraries, not a skill's scripts: the engine
# and the other skills' scripts import them from ../../../../lib/, the reminder
# hooks from ../lib/. The copy carries the directory across and no sed pass
# touches .mjs, so these are assertions rather than copies — if a future
# transform ever prunes or rewrites the tree, the build fails here rather than
# shipping a variant whose engine or hooks cannot resolve their own import.
assert_libs() {
  if [ ! -f "$OUT/lib/canonical.mjs" ]; then
    echo "build: $OUT/lib/canonical.mjs is missing; the emitted engine cannot resolve its write primitives" >&2
    exit 1
  fi
  if [ ! -f "$OUT/lib/state-scan.mjs" ]; then
    echo "build: $OUT/lib/state-scan.mjs is missing; the emitted engine cannot resolve its state reader" >&2
    exit 1
  fi
  if [ ! -f "$OUT/lib/shell-path.mjs" ]; then
    echo "build: $OUT/lib/shell-path.mjs is missing; the reminders and the engine cannot print a command" >&2
    exit 1
  fi
}

# The interface file describes the tree it sits in: the engine is the same
# bytes, but the hooks this host registers and the tool names it calls are its
# own, so the copy carried over from the source is regenerated from this tree.
# It is removed first, so a generator that writes nothing fails the build
# instead of leaving the source's copy in place.
regenerate_interface() {
  rm -f "$OUT/interface.json"
  node "$ROOT/tools/interface.mjs" --root "$OUT" --baseline "$PREVIOUS_INTERFACE" >/dev/null
  if [ ! -f "$OUT/interface.json" ]; then
    echo "build: $OUT/interface.json was not written; the interface generator did not run" >&2
    exit 1
  fi
}
