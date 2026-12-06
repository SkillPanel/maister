#!/bin/bash
# The local proof of tools/publish-dist.sh, run by hand (never by `make test`):
#
#   bash tests/publish-dist-proof.sh [--no-push]
#
# It copies this working tree (uncommitted work included) into a scratch source
# repository with a scratch bare repository as its origin, runs the publish
# from there, and checks what lands on the dist branches: one commit holding
# copilot/, codex/, agy/, opencode/ and the root .agents/plugins/marketplace.json,
# and nothing else. Nothing outside the scratch folders is written. The proof itself never
# runs git push: the scratch origin fetches what it needs from the source
# repository. Every scenario prints PASS, FAIL or SKIP; any FAIL exits 1. It
# needs bash, git, node and make, and runs `make validate` once per build.
#
# --no-push runs the publish with its own --no-push, so nothing at all is
# pushed, not even to the scratch origin: the scratch origin fetches each
# commit the publish built in place of the push. The rejected-push scenario
# needs a real push, and is skipped.
set -uo pipefail

NO_PUSH=0
case "${1:-}" in
  "") ;;
  --no-push) NO_PUSH=1 ;;
  *) echo "usage: bash tests/publish-dist-proof.sh [--no-push]" >&2; exit 2 ;;
esac

REPO="$(cd "$(dirname "$0")/.." && pwd)"
HISTORY_FILE=plugins/maister-copilot/interface.json
NO_BASELINE='no interface baseline found on dist/beta, dist/beta or in the source history'

# The scratch repositories commit under a fixed identity, and the operator's
# own git configuration (signing, hooks, default branch) is never read.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=proof GIT_AUTHOR_EMAIL=proof@example.invalid
export GIT_COMMITTER_NAME=proof GIT_COMMITTER_EMAIL=proof@example.invalid
unset GITHUB_OUTPUT

SCRATCH_DIRS=()
cleanup() {
  local d
  for d in "${SCRATCH_DIRS[@]+"${SCRATCH_DIRS[@]}"}"; do
    # git writes its objects read-only; make them writable so rm needs no -f.
    [ -d "$d" ] && chmod -R u+w "$d" && rm -r "$d"
  done
  return 0
}
trap cleanup EXIT
scratch() {
  local d
  d="$(mktemp -d)" || exit 1
  SCRATCH_DIRS+=("$d")
  printf '%s\n' "$d"
}

FAILED=0
skip() { echo "SKIP ($1) $2: $3"; }
report() { # report <scenario> <description> <reason or empty>
  if [ -z "$3" ]; then
    echo "PASS ($1) $2"
  else
    echo "FAIL ($1) $2: $3"
    FAILED=1
    if [ -f "$LOG" ]; then
      echo "  --- publish output (last 25 lines) ---"
      tail -n 25 "$LOG" | sed 's/^/  | /'
    fi
  fi
}

LOGS="$(scratch)"
LOG="$LOGS/none"
STATUS=0
RUN=0
# publish <source repo> <origin> <args...>: runs the publish from that
# repository the way CI does, keeping its output in $LOG, its exit code in
# $STATUS and the result it wrote to GITHUB_OUTPUT in $RESULT. Under --no-push
# the publish only builds its commit; the origin (the bare repository the
# publish's --remote reads) then fetches it onto the dist branch, which is
# what the push would have done, and the result reads committed.
publish() {
  local src="$1" origin="$2"; shift 2
  RUN=$((RUN + 1))
  LOG="$LOGS/run-$RUN.log"
  local out="$LOGS/run-$RUN.out"
  : > "$out"
  local flags=()
  [ "$NO_PUSH" = 0 ] || flags=(--no-push)
  (cd "$src" && GITHUB_OUTPUT="$out" bash tools/publish-dist.sh "$@" ${flags[@]+"${flags[@]}"}) > "$LOG" 2>&1
  STATUS=$?
  RESULT="$(sed -n 's/^result=//p' "$out" | tail -n 1)"
  if [ "$NO_PUSH" = 1 ] && [ "$STATUS" -eq 0 ] && [ "$RESULT" = built ]; then
    local commit channel
    commit="$(sed -n 's/^commit=//p' "$out" | tail -n 1)"
    channel="$(sed -n 's/^channel=//p' "$out" | tail -n 1)"
    land "$src" "$commit" "$origin" "dist/$channel" >> "$LOG" 2>&1 \
      && RESULT=committed || { STATUS=1; RESULT="not landed"; }
  fi
}
# land <repo> <commit> <bare repo> <branch>: the bare repository fetches the
# commit from the repository onto the branch, a fast-forward only, as a plain
# push would land it.
land() {
  git -C "$1" update-ref refs/proof/landing "$2" \
    && git -C "$3" fetch -q "$1" "refs/proof/landing:refs/heads/$4" \
    && git -C "$1" update-ref -d refs/proof/landing
}
# The scratch origin takes a source branch by fetching it: the proof runs no push.
take_source() { git -C "$1" fetch -q "$2" "refs/heads/$3:refs/heads/$3"; }
# json <file in a commit> <commit> <repo> <expression>: the expression on the
# file's parsed JSON, `j`.
json() {
  git -C "$3" show "$2:$1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(eval(process.argv[1]))})' "$4"
}
# The checks every build commit passes: a tree of exactly .agents/, agy/,
# codex/, copilot/ and opencode/, the root Codex marketplace file the channel's
# and no marketplace file for agy, and every build maister at the source version. Prints the first failing reason, or nothing.
check_build() { # check_build <bare repo> <commit> <marketplace name> <display name> <version>
  local names
  names="$(git -C "$1" ls-tree --name-only "$2" | paste -sd' ' -)"
  if [ "$names" != '.agents agy codex copilot opencode' ]; then echo "the commit holds '$names', not exactly .agents/, agy/, codex/, copilot/ and opencode/"; return; fi
  if [ "$(git -C "$1" ls-tree -r --name-only "$2" -- .agents)" != .agents/plugins/marketplace.json ]; then echo '.agents/ holds more than plugins/marketplace.json'; return; fi
  local wanted got
  wanted="$(node -e 'console.log(JSON.stringify({name:process.argv[1],interface:{displayName:process.argv[2]},plugins:[{name:"maister",source:{source:"local",path:"./codex"},policy:{installation:"AVAILABLE"},category:"Development"}]}))' "$3" "$4")"
  got="$(json .agents/plugins/marketplace.json "$2" "$1" 'JSON.stringify(j)')"
  if [ "$got" != "$wanted" ]; then echo "the root marketplace file is $got, not $wanted"; return; fi
  local copilot codex agy opencode opencode_package
  copilot="$(json copilot/.claude-plugin/plugin.json "$2" "$1" 'j.name+" "+j.version')"
  codex="$(json codex/.codex-plugin/plugin.json "$2" "$1" 'j.name+" "+j.version')"
  agy="$(json agy/plugin.json "$2" "$1" 'j.name+" "+j.version')"
  opencode="$(json opencode/.claude-plugin/plugin.json "$2" "$1" 'j.name+" "+j.version')"
  opencode_package="$(json opencode/package.json "$2" "$1" 'j.name+" "+j.version')"
  if [ "$agy" != "maister $5" ]; then echo "the agy manifest reads '$agy', not 'maister $5'"; return; fi
  if [ -n "$(git -C "$1" ls-tree -r --name-only "$2" -- agy | grep -E '(^|/)(\.agents|marketplace\.json)' || true)" ]; then echo 'the agy build carries a marketplace file'; return; fi
  if [ "$opencode" != "maister $5" ]; then echo "the opencode manifest reads '$opencode', not 'maister $5'"; return; fi
  if [ "$opencode_package" != "maister $5" ]; then echo "the opencode package.json reads '$opencode_package', not 'maister $5'"; return; fi
  if [ "$copilot" != "maister $5" ]; then echo "the Copilot manifest reads '$copilot', not 'maister $5'"; return; fi
  if [ "$codex" != "maister $5" ]; then echo "the Codex manifest reads '$codex', not 'maister $5'"; return; fi
  if git -C "$1" cat-file -e "$2:copilot/.codex-plugin" 2>/dev/null || git -C "$1" cat-file -e "$2:codex/.claude-plugin" 2>/dev/null || git -C "$1" cat-file -e "$2:opencode/.codex-plugin" 2>/dev/null; then echo "a build carries the other host's manifest"; return; fi
}
tip() { git -C "$1" rev-parse -q --verify "refs/heads/$2" 2>/dev/null || true; }
parents() { git -C "$1" rev-list --parents -n 1 "$2" | cut -d' ' -f2-; }
parent_count() { git -C "$1" rev-list --parents -n 1 "$2" | wc -w | tr -d ' '; }

# --- Setup ------------------------------------------------------------------
# The working tree's files, into a scratch source repository. Files deleted
# from the working tree but still in the index are skipped.
SRC="$(scratch)"
(
  cd "$REPO" || exit 1
  git ls-files -co --exclude-standard -z | while IFS= read -r -d '' f; do
    [ -e "$f" ] && printf '%s\0' "$f"
  done | tar --null -T - -cf -
) | tar -xf - -C "$SRC" || { echo "FAIL setup: could not copy the working tree"; exit 1; }

# The last committed Copilot interface file, found the way the publish's
# history lookup finds it.
c="$(git -C "$REPO" log -1 --first-parent --format=%H HEAD -- "$HISTORY_FILE")"
if [ -z "$c" ]; then
  echo "FAIL setup: $HISTORY_FILE is not in this repository's history"
  exit 1
fi
if git -C "$REPO" cat-file -e "$c:$HISTORY_FILE" 2>/dev/null; then obj="$c:$HISTORY_FILE"; else obj="$c^1:$HISTORY_FILE"; fi

git -C "$SRC" init -q -b beta
mkdir -p "$SRC/$(dirname "$HISTORY_FILE")"
git -C "$REPO" show "$obj" > "$SRC/$HISTORY_FILE"
git -C "$SRC" add -A
git -C "$SRC" commit -q -m "Source with the Copilot interface file"
git -C "$SRC" rm -q -r "$(dirname "$HISTORY_FILE")"
git -C "$SRC" commit -q -m "Remove the committed Copilot build"
S1="$(git -C "$SRC" rev-parse HEAD)"
VERSION="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version)' "$SRC/plugins/maister/.claude-plugin/plugin.json")"

BARE="$(scratch)"
git -C "$BARE" init -q --bare
git -C "$SRC" remote add origin "$BARE"
take_source "$BARE" "$SRC" beta || { echo "FAIL setup: the scratch origin could not take the source branch"; exit 1; }

# --- (1) The first publish --------------------------------------------------
desc='the first publish creates dist/beta from the history baseline, with the Codex, agy and opencode builds afresh'
reason=''
publish "$SRC" "$BARE" --source-branch beta --source-sha "$S1"
T1="$(tip "$BARE" dist/beta)"
expected_message="$(printf 'Build copilot, codex, agy and opencode from %s\n\nSource branch: beta\nSource commit: %s' "$S1" "$S1")"
if [ "$STATUS" -ne 0 ]; then reason="exit $STATUS"
elif [ "$RESULT" != committed ]; then reason="result '$RESULT', not committed"
elif [ -z "$T1" ]; then reason='dist/beta was not created on the origin'
elif [ "$(parent_count "$BARE" "$T1")" != 1 ]; then reason='the commit has a parent'
elif [ "$(git -C "$BARE" log -1 --format=%B "$T1")" != "$expected_message" ]; then reason='the message is not the three-line message naming the three builds and the source commit'
elif [ "$(git -C "$BARE" log -1 --format='%an <%ae>|%cn <%ce>' "$T1")" != 'github-actions[bot] <github-actions[bot]@users.noreply.github.com>|github-actions[bot] <github-actions[bot]@users.noreply.github.com>' ]; then reason='the author or committer is not github-actions[bot]'
else
  reason="$(check_build "$BARE" "$T1" maister-plugins-beta 'Maister (beta)' "$VERSION")"
  if [ -z "$reason" ]; then
    v="$(json copilot/interface.json "$T1" "$BARE" j.interface_version)"
    cv="$(json codex/interface.json "$T1" "$BARE" j.interface_version)"
    av="$(json agy/interface.json "$T1" "$BARE" j.interface_version)"
    if [ -z "$v" ] || [ "$v" = 1.0 ]; then reason="the Copilot interface_version is '$v'"
    elif ! grep -q 'interface baseline from the source history' "$LOG"; then reason='the Copilot baseline was not reported from the source history'
    elif [ "$cv" != 1.0 ]; then reason="the Codex interface_version is '$cv', not 1.0"
    elif ! grep -q 'codex interface: no baseline on dist/beta or dist/beta' "$LOG"; then reason='the Codex build was not reported as starting afresh'
    elif [ "$av" != 1.0 ]; then reason="the agy interface_version is '$av', not 1.0"
    elif ! grep -q 'agy interface: no baseline on dist/beta or dist/beta' "$LOG"; then reason='the agy build was not reported as starting afresh'
    elif [ "$(json opencode/interface.json "$T1" "$BARE" j.interface_version)" != 1.0 ]; then reason='the opencode interface_version is not 1.0'
    elif ! grep -q 'opencode interface: no baseline on dist/beta or dist/beta' "$LOG"; then reason='the opencode build was not reported as starting afresh'
    fi
  fi
fi
report 1 "$desc" "$reason"

# A mirror of the origin as it is now, for the rejected push of (4).
MIRROR="$(scratch)"
git clone -q --mirror "$BARE" "$MIRROR/stale.git"

# --- (2) A committed skill edit ---------------------------------------------
desc='a committed skill edit adds a commit on top of the first, the Codex and agy builds versioned against it'
reason=''
printf '\nA line added by the publish proof.\n' >> "$SRC/plugins/maister/skills/quick-dev/SKILL.md"
git -C "$SRC" commit -q -am "Edit a skill"
S2="$(git -C "$SRC" rev-parse HEAD)"
take_source "$BARE" "$SRC" beta
publish "$SRC" "$BARE" --source-branch beta
T2="$(tip "$BARE" dist/beta)"
if [ "$STATUS" -ne 0 ]; then reason="exit $STATUS"
elif [ "$RESULT" != committed ]; then reason="result '$RESULT', not committed"
elif [ "$T2" = "$T1" ]; then reason='dist/beta did not move'
elif [ "$(parents "$BARE" "$T2")" != "$T1" ]; then reason='the new commit is not a child of the first'
elif ! git -C "$BARE" log -1 --format=%B "$T2" | grep -qx "Source commit: $S2"; then reason='the message does not name the new source commit'
elif ! grep -q "codex interface baseline from dist/beta ($T1)" "$LOG"; then reason='the Codex baseline was not reported from dist/beta'
elif ! grep -q "agy interface baseline from dist/beta ($T1)" "$LOG"; then reason='the agy baseline was not reported from dist/beta'
else reason="$(check_build "$BARE" "$T2" maister-plugins-beta 'Maister (beta)' "$VERSION")"
fi
report 2 "$desc" "$reason"

# --- (3) A commit outside the plugin ----------------------------------------
desc='a commit touching only README.md leaves dist/beta unchanged'
reason=''
printf '\nA line added by the publish proof.\n' >> "$SRC/README.md"
git -C "$SRC" commit -q -am "Edit the README"
take_source "$BARE" "$SRC" beta
publish "$SRC" "$BARE" --source-branch beta
if [ "$STATUS" -ne 0 ]; then reason="exit $STATUS"
elif [ "$RESULT" != unchanged ]; then reason="result '$RESULT', not unchanged"
elif [ "$(tip "$BARE" dist/beta)" != "$T2" ]; then reason='dist/beta moved'
fi
report 3 "$desc" "$reason"

# --- (4) A rejected push ----------------------------------------------------
# racer fetches from the stale mirror, where dist/beta is still the first
# commit, and pushes to the origin, where it has moved on.
desc='a push the origin rejects fails the publish and leaves the tip alone'
reason=''
if [ "$NO_PUSH" = 1 ]; then
  skip 4 "$desc" 'it needs a real push, and --no-push runs none'
else
  git -C "$SRC" remote add racer "$MIRROR/stale.git"
  git -C "$SRC" remote set-url --push racer "$BARE"
  publish "$SRC" "$BARE" --source-branch beta --remote racer
  if [ "$STATUS" -eq 0 ]; then reason='the publish exited 0'
  elif [ "$(tip "$BARE" dist/beta)" != "$T2" ]; then reason='the origin tip changed'
  elif ! grep -q 'rejected' "$LOG"; then reason='the failure was not the rejected push'
  fi
  report 4 "$desc" "$reason"
fi

# --- (5) The first stable publish -------------------------------------------
desc='the first dist/stable publish takes the Codex and agy baselines from dist/beta'
reason=''
git -C "$SRC" checkout -q -b master
node -e '
  const fs = require("fs");
  for (const f of process.argv.slice(1)) {
    fs.writeFileSync(f, fs.readFileSync(f, "utf8")
      .replace(/"maister-plugins-beta"/g, "\"maister-plugins\"")
      .replace(/"Maister \(beta\)"/g, "\"Maister\"")
      .replace(/"dist\/beta"/g, "\"dist/stable\""));
  }' "$SRC/.claude-plugin/marketplace.json" "$SRC/.github/plugin/marketplace.json" "$SRC/.agents/plugins/marketplace.json"
git -C "$SRC" commit -q -am "Switch the marketplaces to the stable channel"
S5="$(git -C "$SRC" rev-parse HEAD)"
take_source "$BARE" "$SRC" master
publish "$SRC" "$BARE" --source-branch master
T5="$(tip "$BARE" dist/stable)"
if [ "$STATUS" -ne 0 ]; then reason="exit $STATUS"
elif [ "$RESULT" != committed ]; then reason="result '$RESULT', not committed"
elif [ -z "$T5" ]; then reason='dist/stable was not created on the origin'
elif [ "$(parent_count "$BARE" "$T5")" != 1 ]; then reason='the commit has a parent'
elif ! grep -q '^publish: interface baseline from dist/beta' "$LOG"; then reason='the Copilot baseline was not reported from dist/beta'
elif ! grep -q "codex interface baseline from dist/beta ($T2)" "$LOG"; then reason='the Codex baseline was not reported from dist/beta'
elif ! grep -q "agy interface baseline from dist/beta ($T2)" "$LOG"; then reason='the agy baseline was not reported from dist/beta'
elif ! git -C "$BARE" log -1 --format=%B "$T5" | grep -qx "Source branch: master"; then reason='the message does not name the master branch'
elif ! git -C "$BARE" log -1 --format=%B "$T5" | grep -qx "Source commit: $S5"; then reason='the message does not name the source commit'
elif [ "$(tip "$BARE" dist/beta)" != "$T2" ]; then reason='dist/beta moved'
else reason="$(check_build "$BARE" "$T5" maister-plugins Maister "$VERSION")"
fi
report 5 "$desc" "$reason"

# --- (6) An older commit ----------------------------------------------------
desc='an older commit than the one dist/beta was built from ends stale'
reason=''
git -C "$SRC" checkout -q --detach "$S1"
publish "$SRC" "$BARE" --source-branch beta
if [ "$STATUS" -ne 0 ]; then reason="exit $STATUS"
elif [ "$RESULT" != stale ]; then reason="result '$RESULT', not stale"
elif [ "$(tip "$BARE" dist/beta)" != "$T2" ]; then reason='dist/beta moved'
fi
report 6 "$desc" "$reason"

# --- (7) No baseline anywhere -----------------------------------------------
desc='a source with no history file and no dist branch has no Copilot baseline, though the Codex build could start afresh'
reason=''
FRESH="$(scratch)"
git -C "$SRC" archive "$S1" | tar -xf - -C "$FRESH"
git -C "$FRESH" init -q -b beta
git -C "$FRESH" add -A
git -C "$FRESH" commit -q -m "Source with no Copilot build in its history"
FRESH_ORIGIN="$(scratch)"
git -C "$FRESH_ORIGIN" init -q --bare
git -C "$FRESH" remote add origin "$FRESH_ORIGIN"
take_source "$FRESH_ORIGIN" "$FRESH" beta
publish "$FRESH" "$FRESH_ORIGIN" --source-branch beta
if [ "$STATUS" -ne 1 ]; then reason="exit $STATUS, not 1"
elif ! grep -qF "$NO_BASELINE" "$LOG"; then reason='the no-baseline message was not printed'
elif [ -n "$(git -C "$FRESH_ORIGIN" for-each-ref 'refs/heads/dist/')" ]; then reason='a dist branch was pushed'
fi
report 7 "$desc" "$reason"

# --- (8)-(12) Refusals that run before anything is built ---------------------
# Each stops the publish with exit 1 and leaves the dist branches where they
# were. SRC is still at the first source commit, detached.
T6="$(tip "$BARE" dist/beta)"
T6_STABLE="$(tip "$BARE" dist/stable)"

desc='a source commit that is not the checked-out HEAD is refused'
reason=''
publish "$SRC" "$BARE" --source-branch beta --source-sha "$S2"
if [ "$STATUS" -ne 1 ]; then reason="exit $STATUS, not 1"
elif ! grep -q 'HEAD is .*, not the source commit' "$LOG"; then reason='the HEAD message was not printed'
elif [ "$(tip "$BARE" dist/beta)" != "$T6" ]; then reason='dist/beta moved'
fi
report 8 "$desc" "$reason"

desc='a working tree with an uncommitted file is refused'
reason=''
printf 'stray\n' > "$SRC/stray.txt"
publish "$SRC" "$BARE" --source-branch beta
rm "$SRC/stray.txt"
if [ "$STATUS" -ne 1 ]; then reason="exit $STATUS, not 1"
elif ! grep -q 'the working tree is not clean' "$LOG"; then reason='the dirty-tree message was not printed'
elif [ "$(tip "$BARE" dist/beta)" != "$T6" ]; then reason='dist/beta moved'
fi
report 9 "$desc" "$reason"

desc='a master push whose marketplace file still lists dist/beta is refused'
reason=''
publish "$SRC" "$BARE" --source-branch master
if [ "$STATUS" -ne 1 ]; then reason="exit $STATUS, not 1"
elif ! grep -q "lists the build from 'dist/beta', while this push publishes dist/stable" "$LOG"; then reason='the marketplace-ref message was not printed'
elif [ "$(tip "$BARE" dist/stable)" != "$T6_STABLE" ]; then reason='dist/stable moved'
fi
report 10 "$desc" "$reason"

desc='a source that has diverged from the commit dist/beta was built from is refused'
reason=''
git -C "$SRC" commit -q --allow-empty -m "A sibling of the second source commit"
S11="$(git -C "$SRC" rev-parse HEAD)"
publish "$SRC" "$BARE" --source-branch beta
if [ "$STATUS" -ne 1 ]; then reason="exit $STATUS, not 1"
elif ! grep -q 'has diverged from' "$LOG"; then reason='the divergence message was not printed'
elif [ "$(tip "$BARE" dist/beta)" != "$T6" ]; then reason='dist/beta moved'
fi
report 11 "$desc" "$reason"

desc='a dist tip whose message names no source commit is refused'
reason=''
empty_tree="$(git -C "$FRESH" hash-object -t tree -w /dev/null)"
foreign="$(printf 'Not written by the publish\n' | git -C "$FRESH" commit-tree "$empty_tree")"
land "$FRESH" "$foreign" "$FRESH_ORIGIN" dist/beta
publish "$FRESH" "$FRESH_ORIGIN" --source-branch beta
if [ "$STATUS" -ne 1 ]; then reason="exit $STATUS, not 1"
elif ! grep -q 'names no source commit' "$LOG"; then reason='the no-source-commit message was not printed'
elif [ "$(tip "$FRESH_ORIGIN" dist/beta)" != "$foreign" ]; then reason='dist/beta moved'
fi
report 12 "$desc" "$reason"

# --- (13)-(14) Dist branches from before the Codex build ---------------------
# A second scratch origin whose dist branches hold copilot/ only, as the
# branches the Copilot-only publish wrote do.
OLD_ORIGIN="$(scratch)"
git -C "$OLD_ORIGIN" init -q --bare
git -C "$SRC" remote add old "$OLD_ORIGIN"
copilot_only() { # copilot_only <build commit> <source branch> <source commit>: a commit holding only its copilot/
  local tree
  tree="$(printf '040000 tree %s\tcopilot\n' "$(git -C "$BARE" rev-parse "$1:copilot")" | git -C "$BARE" mktree)"
  printf 'Build copilot from %s\n\nSource branch: %s\nSource commit: %s\n' "$3" "$2" "$3" | git -C "$BARE" commit-tree "$tree"
}
OLD_BETA="$(copilot_only "$T1" beta "$S1")"
land "$BARE" "$OLD_BETA" "$OLD_ORIGIN" dist/beta

desc='a dist/beta holding copilot/ only gets the Codex and agy builds afresh, Copilot versioned against it'
reason=''
publish "$SRC" "$OLD_ORIGIN" --source-branch beta --remote old
T13="$(tip "$OLD_ORIGIN" dist/beta)"
if [ "$STATUS" -ne 0 ]; then reason="exit $STATUS"
elif [ "$RESULT" != committed ]; then reason="result '$RESULT', not committed"
elif [ "$(parents "$OLD_ORIGIN" "$T13")" != "$OLD_BETA" ]; then reason='the new commit is not a child of the copilot-only tip'
elif ! grep -q "^publish: interface baseline from dist/beta ($OLD_BETA)" "$LOG"; then reason='the Copilot baseline was not reported from dist/beta'
elif ! grep -q 'codex interface: no baseline on dist/beta or dist/beta' "$LOG"; then reason='the Codex build was not reported as starting afresh'
elif ! grep -q 'agy interface: no baseline on dist/beta or dist/beta' "$LOG"; then reason='the agy build was not reported as starting afresh'
elif ! git -C "$OLD_ORIGIN" log -1 --format=%B "$T13" | grep -qx "Source commit: $S11"; then reason='the message does not name the source commit'
else reason="$(check_build "$OLD_ORIGIN" "$T13" maister-plugins-beta 'Maister (beta)' "$VERSION")"
fi
report 13 "$desc" "$reason"

desc='a dist/stable holding copilot/ only takes the Codex and agy baselines from dist/beta'
reason=''
OLD_STABLE="$(copilot_only "$T5" master "$S5")"
land "$BARE" "$OLD_STABLE" "$OLD_ORIGIN" dist/stable
git -C "$SRC" checkout -q master
publish "$SRC" "$OLD_ORIGIN" --source-branch master --remote old
T14="$(tip "$OLD_ORIGIN" dist/stable)"
if [ "$STATUS" -ne 0 ]; then reason="exit $STATUS"
elif [ "$RESULT" != committed ]; then reason="result '$RESULT', not committed"
elif [ "$(parents "$OLD_ORIGIN" "$T14")" != "$OLD_STABLE" ]; then reason='the new commit is not a child of the copilot-only tip'
elif ! grep -q "^publish: interface baseline from dist/stable ($OLD_STABLE)" "$LOG"; then reason='the Copilot baseline was not reported from dist/stable'
elif ! grep -q "codex interface baseline from dist/beta ($T13)" "$LOG"; then reason='the Codex baseline was not reported from dist/beta'
elif ! grep -q "agy interface baseline from dist/beta ($T13)" "$LOG"; then reason='the agy baseline was not reported from dist/beta'
else reason="$(check_build "$OLD_ORIGIN" "$T14" maister-plugins Maister "$VERSION")"
fi
report 14 "$desc" "$reason"

# --- (15)-(17) The agy checks that run after the build ----------------------
# A scratch origin holding the master build (T5, agy at 1.0), and a `make`
# in front of the real one that edits the agy tree after validate has passed,
# as a build of the wrong name, the wrong version or an older interface would
# leave it. SRC is on master, at the source commit T5 was built from.
TAMPER_ORIGIN="$(scratch)"
git -C "$TAMPER_ORIGIN" init -q --bare
land "$BARE" "$T5" "$TAMPER_ORIGIN" dist/stable
git -C "$SRC" remote add tamper "$TAMPER_ORIGIN"
FAKE_BIN="$(scratch)"
REAL_MAKE="$(command -v make)"
cat > "$FAKE_BIN/make" <<FAKE
#!/bin/bash
"$REAL_MAKE" "\$@" || exit \$?
for a in "\$@"; do
  case "\$a" in AGY_VARIANT=*) dir="\${a#AGY_VARIANT=}" ;; esac
done
[ -n "\${PROOF_TAMPER:-}" ] && [ -n "\${dir:-}" ] || exit 0
node -e '
  const fs = require("fs");
  const [dir, how] = process.argv.slice(1);
  const edit = (f, fn) => { const j = JSON.parse(fs.readFileSync(f, "utf8")); fn(j); fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\\n"); };
  if (how === "name") edit(dir + "/plugin.json", (j) => { j.name = "other"; });
  if (how === "version") edit(dir + "/plugin.json", (j) => { j.version = "0.0.1"; });
  if (how === "behind") edit(dir + "/interface.json", (j) => { j.interface_version = "0.1"; });
' "\$dir" "\$PROOF_TAMPER"
FAKE
chmod +x "$FAKE_BIN/make"

tampered_publish() { # tampered_publish <how>
  PATH="$FAKE_BIN:$PATH" PROOF_TAMPER="$1" publish "$SRC" "$TAMPER_ORIGIN" --source-branch master --remote tamper
}

desc='an agy build with the wrong name is refused'
reason=''
tampered_publish name
if [ "$STATUS" -ne 1 ]; then reason="exit $STATUS, not 1"
elif ! grep -q 'the agy build is named "other", not maister' "$LOG"; then reason='the agy name message was not printed'
elif [ "$(tip "$TAMPER_ORIGIN" dist/stable)" != "$T5" ]; then reason='dist/stable moved'
fi
report 15 "$desc" "$reason"

desc='an agy build with the wrong version is refused'
reason=''
tampered_publish version
if [ "$STATUS" -ne 1 ]; then reason="exit $STATUS, not 1"
elif ! grep -q "the agy build carries version 0.0.1, not the source plugin version $VERSION" "$LOG"; then reason='the agy version message was not printed'
elif [ "$(tip "$TAMPER_ORIGIN" dist/stable)" != "$T5" ]; then reason='dist/stable moved'
fi
report 16 "$desc" "$reason"

desc='an agy interface behind its baseline is refused'
reason=''
tampered_publish behind
if [ "$STATUS" -ne 1 ]; then reason="exit $STATUS, not 1"
elif ! grep -q "agy interface baseline from dist/stable ($T5)" "$LOG"; then reason='the agy baseline was not read from dist/stable'
elif ! grep -q "the agy build's interface_version 0.1 is behind the baseline's" "$LOG"; then reason='the agy behind-baseline message was not printed'
elif [ "$(tip "$TAMPER_ORIGIN" dist/stable)" != "$T5" ]; then reason='dist/stable moved'
fi
report 17 "$desc" "$reason"

desc='no marketplace file is written for agy: the root file lists codex alone, and agy/ holds none'
reason=''
if [ "$(json .agents/plugins/marketplace.json "$T5" "$BARE" 'j.plugins.map((p) => p.name + ":" + p.source.path).join()')" != 'maister:./codex' ]; then reason='the root marketplace file lists more than the codex/ build'
elif [ "$(git -C "$BARE" ls-tree -r --name-only "$T5" | grep -c marketplace)" != 1 ]; then reason='the commit holds a marketplace file besides the root one'
fi
report 18 "$desc" "$reason"

# --- (19) The version invariant covers the opencode package -----------------
# The scratch source's opencode build is made to write a package.json at a
# version other than the plugin's; the publish refuses it before any commit.
# `make validate`'s opencode lint reads the same file and stops it first, with
# the version invariant behind it; either way nothing is committed or pushed.
SKEW_ORIGIN="$(scratch)"
git -C "$SKEW_ORIGIN" init -q --bare
git -C "$SRC" checkout -q beta
node -e '
  const fs = require("fs");
  const f = process.argv[1];
  const s = fs.readFileSync(f, "utf8");
  const from = "version: manifest.version,\n  description: kept.description,";
  if (!s.includes(from)) { console.error("the proof cannot find the package version line"); process.exit(1); }
  fs.writeFileSync(f, s.replace(from, "version: `${manifest.version}-skew`,\n  description: kept.description,"));
' "$SRC/platforms/opencode/build.sh" || { echo "FAIL setup: the opencode build could not be altered for (19)"; exit 1; }
git -C "$SRC" commit -q -am "Make the opencode package version differ"
take_source "$SKEW_ORIGIN" "$SRC" beta
desc='an opencode/package.json at another version than the plugin is refused'
reason=''
publish "$SRC" "$SKEW_ORIGIN" --source-branch beta
if [ "$STATUS" -eq 0 ]; then reason="the publish exited 0"
elif ! grep -qE 'opencode/package.json: the package version ".*-skew" is not the source version|the opencode build carries version .*-skew, not the source plugin version' "$LOG"; then reason='the opencode version refusal was not printed'
elif [ -n "$(git -C "$SKEW_ORIGIN" for-each-ref 'refs/heads/dist/')" ]; then reason='a dist branch was pushed'
fi
report 19 "$desc" "$reason"

exit "$FAILED"
