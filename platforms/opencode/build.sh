#!/bin/bash
# Builds the opencode copy of the plugin from plugins/maister.
#   usage: build.sh [--out DIR] [--baseline FILE] [--require-baseline]
#   --out DIR           where the build goes (default dist/opencode); replaced whole
#   --baseline FILE     the interface file this build replaces, to version against
#   --require-baseline  refuse to build when there is no baseline at all
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
CORE="$ROOT/plugins/maister"
# shellcheck source=../lib.sh
. "$ROOT/platforms/lib.sh"

usage() {
  echo "usage: build.sh [--out DIR] [--baseline FILE] [--require-baseline]" >&2
  exit 2
}

OUT_ARG="$ROOT/dist/opencode"
BASELINE=""
REQUIRE_BASELINE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --out=?*) OUT_ARG="${1#--out=}" ;;
    --out) [ -n "${2:-}" ] || usage; OUT_ARG="$2"; shift ;;
    --baseline=?*) BASELINE="${1#--baseline=}" ;;
    --baseline) [ -n "${2:-}" ] || usage; BASELINE="$2"; shift ;;
    --require-baseline) REQUIRE_BASELINE=1 ;;
    *) usage ;;
  esac
  shift
done

resolve_output

# An opencode build is the folder holding package.json, the one marker only
# this tree carries; the guards replace no other non-empty folder.
guard_output package.json

take_baseline

rm -rf "$OUT"
cp -r "$CORE" "$OUT"
strip_crlf "$OUT"

# What opencode cannot run is dropped:
#   - display.mjs is a Claude Code hooks module (opencode loads no modules of
#     that kind), so it goes with its state contract, the API declarations and
#     the tsconfig.json Claude Code lays beside a plugin it loads from a folder;
#   - post-compact-reminder.mjs and edition-check.mjs: neither has a counterpart
#     on this host;
#   - hooks/hooks.json: opencode registers hooks from a JavaScript module, not
#     from a hooks file, so the source's registrations would never run.
rm -rf "$OUT/types" "$OUT/.claude-plugin/types" "$OUT/tsconfig.json" \
  "$OUT/hooks/display.mjs" "$OUT/hooks/post-compact-reminder.mjs" "$OUT/hooks/edition-check.mjs" \
  "$OUT/hooks/hooks.json"

# 1. The manifests. The source's .claude-plugin/plugin.json stays, with its
#    description naming opencode and without its `types` key (types/ is gone),
#    and package.json is written beside it: the plugin's name (which must stay
#    `maister`), its version, an ES module and the module file opencode loads.
node - "$CORE/.claude-plugin/plugin.json" "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const [source, out] = process.argv.slice(2);
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
let manifest;
try { manifest = JSON.parse(fs.readFileSync(source, 'utf8')); } catch (error) { fail(`${source} is not a JSON manifest: ${error.message}`); }
if (manifest.name !== 'maister') fail(`the source manifest is named '${manifest.name}', not 'maister'; opencode would list its skills under another prefix`);
if (typeof manifest.version !== 'string' || !/^[A-Za-z0-9.+_-]+$/.test(manifest.version)) {
  fail(`the source manifest's version '${manifest.version}' holds a character the package file refuses; only ASCII letters, digits, '.', '+', '_' and '-' are allowed`);
}
if (typeof manifest.description !== 'string' || !manifest.description.includes('for Claude Code')) {
  fail(`the source manifest's description does not say 'for Claude Code'; the build cannot name opencode in its place`);
}
const { types, ...kept } = manifest;
kept.description = manifest.description.replace('for Claude Code', 'for opencode');
fs.writeFileSync(path.join(out, '.claude-plugin/plugin.json'), `${JSON.stringify(kept, null, 2)}\n`);
const pkg = {
  name: manifest.name,
  version: manifest.version,
  description: kept.description,
  type: 'module',
  main: './plugin.mjs',
  exports: './plugin.mjs',
  ...Object.fromEntries(['author', 'license', 'repository', 'homepage', 'keywords'].filter(key => key in manifest).map(key => [key, manifest[key]])),
};
fs.writeFileSync(path.join(out, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
JS

# 2. The host marker. The engine learns which host a copy ships for from one
#    line of lib/host.mjs, `export const SHIPPED_HOST = 'claude';`, switched
#    here; a marker the switch cannot find stops the build.
if [ -f "$OUT/lib/host.mjs" ]; then
  sedi -e "s/^export const SHIPPED_HOST = 'claude';\$/export const SHIPPED_HOST = 'opencode';/" "$OUT/lib/host.mjs"
fi
if ! grep -q "^export const SHIPPED_HOST = 'opencode';\$" "$OUT/lib/host.mjs" 2>/dev/null; then
  echo "build: $OUT/lib/host.mjs names no SHIPPED_HOST line; the engine would take this build for Claude Code's" >&2
  exit 1
fi

# 3. The hook scripts. Each names its shape on one line,
#    `const HOOK_SHAPE = 'claude';`, switched here to `opencode`; a script
#    without the line stops the build.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const dir = path.join(out, 'hooks');
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
const LINE = /^const HOOK_SHAPE = 'claude';$/m;
const scripts = fs.readdirSync(dir).filter(name => name.endsWith('.mjs'));
if (scripts.length === 0) fail(`${path.relative(out, dir).split(path.sep).join('/')} holds no hook script`);
for (const name of scripts) {
  const file = path.join(dir, name);
  const text = fs.readFileSync(file, 'utf8');
  if (!LINE.test(text)) fail(`hooks/${name} names no HOOK_SHAPE line; opencode would read its payload as Claude Code's`);
  fs.writeFileSync(file, text.replace(LINE, "const HOOK_SHAPE = 'opencode';"));
}
JS

# 4. Ask the engine for opencode's models: `dispatch-model --host=opencode`
#    answers with the model a project's cell names, and a subagent call takes
#    no effort field, so where prose names the two fields together the second
#    goes. Either text missing stops the build.
for pattern in '--host=claude' '`model` and `effort`'; do
  if ! grep -rqF --include='*.md' -- "$pattern" "$OUT"; then
    echo "build: no file holds $pattern; the rewrite to opencode's has nothing to rewrite" >&2
    exit 1
  fi
done
find "$OUT" -name "*.md" | while read f; do
  sedi -e 's/--host=claude/--host=opencode/g' -e 's/`model` and `effort`/`model` (opencode takes no effort field)/g' "$f"
done

# 5. The question picker, rendered for a tool without option previews
#    (render_plain_picker), and the passages marked for opencode in every skill
#    file and agent: Claude Code's are dropped and the other hosts' commented
#    out (render_host_passages).
find "$OUT/skills" -name "*.md" | while read f; do
  render_plain_picker "$f"
done
find "$OUT/skills" "$OUT/agents" -name "*.md" | while read f; do
  render_host_passages opencode "$f"
done

# 6. The plugin module package.json names: opencode loads it to register the
#    skills, the commands and the hooks. A build without it would install a
#    plugin that loads nothing, so a missing module stops the build.
if [ ! -f "$ROOT/platforms/opencode/plugin.mjs" ]; then
  echo "build: platforms/opencode/plugin.mjs is missing; the tree would hold no module for opencode to load" >&2
  exit 1
fi
cp "$ROOT/platforms/opencode/plugin.mjs" "$OUT/plugin.mjs"

# The variant's own install surface, copied last: it is written for opencode
# already, and no substitution applies to it.
cp "$ROOT/platforms/opencode/README.md" "$OUT/README.md"

assert_libs
regenerate_interface

echo "Built opencode variant at $OUT"
