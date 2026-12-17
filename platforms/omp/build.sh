#!/bin/bash
# Builds the oh-my-pi copy of the plugin from plugins/maister.
#   usage: build.sh [--out DIR] [--baseline FILE] [--require-baseline]
#   --out DIR           where the build goes (default dist/omp); replaced whole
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

OUT_ARG="$ROOT/dist/omp"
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

# An omp build is the folder holding package.json, the one marker only
# this tree carries; the guards replace no other non-empty folder.
guard_output package.json

take_baseline

rm -rf "$OUT"
cp -r "$CORE" "$OUT"
strip_crlf "$OUT"

# What omp cannot run is dropped:
#   - display.mjs is a Claude Code hooks module (omp loads no modules of
#     that kind), so it goes with its state contract, the API declarations and
#     the tsconfig.json Claude Code lays beside a plugin it loads from a folder;
#   - hooks/hooks.json: omp registers hooks from an extension module, not from
#     a hooks file, so the source's registrations would never run;
#   - the two question hooks: the engine prints omp's `ask` call itself and the
#     answer comes back as the tool's result, so there is no call to hand over
#     and no note the engine reads on this host;
#   - post-compact-reminder.mjs: omp rebuilds the system prompt every turn and
#     never compacts it, so the extension's start texts are never lost.
# The guard, the skill-invocation reminder and edition-check.mjs stay: the
# extension starts them as plain Node processes.
rm -rf "$OUT/types" "$OUT/.claude-plugin/types" "$OUT/tsconfig.json" \
  "$OUT/hooks/display.mjs" "$OUT/hooks/hooks.json" \
  "$OUT/hooks/hand-over-question.mjs" "$OUT/hooks/record-question-outcome.mjs" "$OUT/hooks/post-compact-reminder.mjs"

# 1. The manifests. The source's .claude-plugin/plugin.json stays — on omp it
#    is the dialect marker: a package that holds it gets Claude-dialect agent
#    translation on every install route, link included (the manifest decides
#    the dialect, not the registry). Its description names oh-my-pi and it
#    loses its `types` key (types/ is gone). package.json is written beside it:
#    the plugin's name (which must stay `maister` — the skill names are built
#    from it), its version, an ES module, the extension module omp loads and
#    the nested `omp` manifest key that declares it.
node - "$CORE/.claude-plugin/plugin.json" "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const [source, out] = process.argv.slice(2);
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
let manifest;
try { manifest = JSON.parse(fs.readFileSync(source, 'utf8')); } catch (error) { fail(`${source.split(path.sep).join('/')} is not a JSON manifest: ${error.message}`); }
if (manifest.name !== 'maister') fail(`the source manifest is named '${manifest.name}', not 'maister'; omp would list its skills under another name`);
if (typeof manifest.version !== 'string' || !/^[A-Za-z0-9.+_-]+$/.test(manifest.version)) {
  fail(`the source manifest's version '${manifest.version}' holds a character the package file refuses; only ASCII letters, digits, '.', '+', '_' and '-' are allowed`);
}
if (typeof manifest.description !== 'string' || !manifest.description.includes('for Claude Code')) {
  fail(`the source manifest's description does not say 'for Claude Code'; the build cannot name oh-my-pi in its place`);
}
const { types, ...kept } = manifest;
kept.description = manifest.description.replace('for Claude Code', 'for oh-my-pi');
fs.writeFileSync(path.join(out, '.claude-plugin/plugin.json'), `${JSON.stringify(kept, null, 2)}\n`);
const pkg = {
  name: manifest.name,
  version: manifest.version,
  description: kept.description,
  type: 'module',
  main: './extension.mjs',
  exports: './extension.mjs',
  omp: { extensions: ['./extension.mjs'] },
  ...Object.fromEntries(['author', 'license', 'repository', 'homepage', 'keywords'].filter(key => key in manifest).map(key => [key, manifest[key]])),
};
fs.writeFileSync(path.join(out, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
JS

# 2. The host marker. The engine learns which host a copy ships for from one
#    line of lib/host.mjs, `export const SHIPPED_HOST = 'claude';`, switched
#    here; a marker the switch cannot find stops the build.
if [ -f "$OUT/lib/host.mjs" ]; then
  sedi -e "s/^export const SHIPPED_HOST = 'claude';\$/export const SHIPPED_HOST = 'omp';/" "$OUT/lib/host.mjs"
fi
if ! grep -q "^export const SHIPPED_HOST = 'omp';\$" "$OUT/lib/host.mjs" 2>/dev/null; then
  echo "build: $OUT/lib/host.mjs names no SHIPPED_HOST line; the engine would take this build for Claude Code's" >&2
  exit 1
fi

# 3. The hook scripts the extension feeds. Each names its shape on one line,
#    `const HOOK_SHAPE = 'claude';`, switched here to `omp`; a script without
#    the line stops the build. edition-check.mjs carries no such line and no
#    branch: its SessionStart-shaped output is read as it is. Under 'omp' every script takes its Claude-shaped branch,
#    which is the shape the extension feeds and reads (the guard's subagent
#    key is `agent_type`, which the extension sets from the session's agent).
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const dir = path.join(out, 'hooks');
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
const LINE = /^const HOOK_SHAPE = 'claude';$/m;
const REQUIRED = ['block-destructive-commands.mjs', 'skill-invocation-reminder.mjs', 'edition-check.mjs'];
const scripts = fs.readdirSync(dir).filter(name => name.endsWith('.mjs'));
if (scripts.length === 0) fail(`${path.relative(out, dir).split(path.sep).join('/')} holds no hook script`);
for (const name of REQUIRED) {
  if (!scripts.includes(name)) fail(`hooks/${name} is missing; the extension would feed a guard that is not there`);
}
for (const name of scripts) {
  const file = path.join(dir, name);
  const text = fs.readFileSync(file, 'utf8');
  if (!LINE.test(text)) {
    if (REQUIRED.includes(name) && name !== 'edition-check.mjs') fail(`hooks/${name} names no HOOK_SHAPE line; omp would read its payload as Claude Code's by accident`);
    continue;
  }
  fs.writeFileSync(file, text.replace(LINE, "const HOOK_SHAPE = 'omp';"));
}
JS

# 3b. The reminder's text is omp's: a typed maister command is invoked in its
#     flat form and a skill loads by reading its `skill://` URI, the gate rule
#     asks with the `ask` tool and names no permission mode (omp has approval
#     modes of its own, and the `ask` tool needs an interactive session), and
#     an agent is dispatched through the `task` tool on the model alone. The
#     plugin-root and engine-call paragraphs stay word for word: the lints
#     hold them, and the script's own location names the root on every host.
#     The source script is unchanged; a text that is missing stops the build.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
const REMINDER = [
  ["When any /maister:* command appears in the user's prompt, you MUST invoke it via the Skill tool as your FIRST action.",
    "When a maister command or skill appears in the user's prompt, you MUST invoke it as your FIRST action: a command is typed in its flat form (`/work`, `/reviews-spec`), a skill loads by reading `skill://` and its name (`skill://maister:development`)."],
  ['you MUST invoke AskUserQuestion at every', 'you MUST invoke the `ask` tool at every'],
  [' (auto / acceptEdits / bypassPermissions)', ''],
  ['dispatch it through the Task tool, on the model and effort the engine prints for it.', 'dispatch it through the `task` tool, on the model the engine prints for it.'],
];
const file = path.join(out, 'hooks', 'skill-invocation-reminder.mjs');
let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fail('hooks/skill-invocation-reminder.mjs is missing; an omp session would start without the reminder');
for (const [from, to] of REMINDER) {
  if (text.split(from).length !== 2) fail(`the reminder does not hold "${from}" once; the source changed under the rewrite`);
  text = text.replace(from, () => to);
}
for (const [what, pattern] of [['AskUserQuestion', /AskUserQuestion/], ['the Skill tool', /Skill tool/], ['the Task tool', /Task tool/], ['a Claude Code permission mode', /acceptEdits|bypassPermissions/]]) {
  if (pattern.test(text)) fail(`the reminder still names ${what}, which omp has none of`);
}
if (!text.includes('MAISTER PLUGIN ROOT')) fail('the reminder lost its plugin-root paragraph; an omp session would have no plugin root');
if (!text.includes('one `workflow.mjs <verb>` per shell call')) fail('the reminder lost the engine-call rule, which the lints hold word for word');
fs.writeFileSync(file, text);
JS

# 4. The question picker, rendered for a tool without option previews
#    (render_plain_picker), and the passages marked for omp in every skill
#    file and agent: Claude Code's are dropped, omp's uncommented and the
#    other hosts' dropped (render_host_passages). They are rendered before the
#    prose rewrites, so each rewrite and its leftover check reads only the text
#    omp keeps.
find "$OUT/skills" -name "*.md" | while read f; do
  render_plain_picker "$f"
done
find "$OUT/skills" "$OUT/agents" -name "*.md" | while read f; do
  render_host_passages omp "$f"
done

# 5. The prose rewrites, each from text the source holds; a rewrite whose text
#    is missing stops the build, so a reworded source is never shipped half
#    rewritten, and a leftover check closes each group. A rule may span a line
#    break, so they run on whole files: every skill, agent and command, which
#    omp keeps as commands.
#    - A skill loads by reading its `skill://` URI: omp has no skill tool. A
#      skill reference keeps the name the source gives it — `maister:<name>`
#      is the registered name on omp, prefix and all.
#    - The docs index is named in a plain read line; an @ import is a user-
#      input feature and omp would leave it as text in a skill's prose.
#    - The 2.x line: no 2.x build exists for omp to stay on.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = ['skills', 'agents', 'commands'].flatMap(dir => markdown(path.join(out, dir)));
const load = (ref, cap = false) => `${cap ? 'Load' : 'load'} the skill \`${ref}\` by reading \`skill://${ref}\``;
const RULES = [
  // the work command and the commands that delegate
  ['the work command\'s note', /The `<command-name>` tag refers to THIS command only — you MUST still use the Skill tool to invoke those other skills when instructed below\./g,
    'Where a step below names another skill, load it by reading its `skill://` URI and follow it.'],
  ['a command\'s tag note', / The `<command-name>` tag refers to THIS command, not the target\./g, ''],
  ['the work command\'s routing step', /Use Skill tool to invoke appropriate orchestrator skill/g, 'Read the appropriate orchestrator skill by its `skill://` URI'],
  ['the work command\'s routing heading', /\*\*Route using Skill tool:\*\*/g, '**Route by loading the orchestrator skill:**'],
  ['the work command\'s routing block', /^Use Skill tool:\n([ \t]*)skill: "maister:\[orchestrator-name\]"$/gm, (all, indent) => `Read the orchestrator skill and follow it, at:\n${indent}skill://maister:[orchestrator-name]`],
  ['the work command\'s start step', /with the Skill tool — `maister:<type>`/g, 'by reading its `skill://` URI — `maister:<type>`'],
  ['the work command\'s orchestrator line', /routes to the appropriate orchestrator via Skill tool:/g, 'routes to the appropriate orchestrator, read at its `skill://` URI:'],
  ['the work command\'s loading line', /Uses Skill tool for immediate orchestrator loading/g, 'Reads the orchestrator skill at once for immediate loading'],
  // invocations naming the skill
  ['an invocation through the Skill tool', /\b([Ii])nvoke (?:the )?`((?:maister:)?[a-z0-9-]+)`(?: skill)?\s+(?:with|via|through)\s+(?:the\s+)?Skill\s+tool(\s+and(?=\s))?/g,
    (all, i, ref, and) => `${load(ref, i === 'I')}${and ? ', with' : ' and follow it'}`],
  ['a run through the Skill tool', /\b([Rr])un(s?) (?:the )?`((?:maister:)?[a-z0-9-]+)`(?: skill)?\s+(?:with|through)\s+the\s+Skill\s+tool/g,
    (all, r, s, ref) => `${r === 'R' ? 'Load' : 'load'}${s} the skill \`${ref}\` by reading its \`skill://\` URI and follow${s} it`],
  ['an inline call through the Skill tool', /as\s+one\s+inline\s+call\s+of\s+the\s+`((?:maister:)?[a-z0-9-]+)`\s+skill\s+through\s+the\s+Skill\s+tool/g,
    (all, ref) => `by ${load(ref)} once, inline`],
  ['a hand-off named with the Skill tool', /\(Skill tool,\s+`((?:maister:)?[a-z0-9-]+)`\)/g,
    (all, ref) => `(its \`skill://\` URI, the skill \`${ref}\`)`],
  ['init\'s note on skills', /Use the \*\*Skill tool\*\* only for/g, 'Use a **`skill://` read** only for'],
  ['init\'s note on returning', /; the Skill tool does not\./g, '; a skill read by its URI does not.'],
  ['the instructions template\'s invocation line', /command is invoked, execute it via the Skill tool immediately/g, 'command is invoked, load its skill by reading its `skill://` URI immediately'],
  ['the skill step convention', /\| `skill:` step \| Skill tool, given/g, '| `skill:` step | The skill\'s `skill://` URI, given'],
  ['the skill scheme', /A skill, through the host's Skill tool/g, 'A skill, read at its `skill://` URI'],
  ['the framework\'s delegation line', /\*\*Delegation\*\*: Skill tool for skills,/g, '**Delegation**: the `skill://` read for skills,'],
  // the docs index
  ['the index import', /Read @\.maister\/docs\/INDEX\.md to see what's documented\./g, 'Read `.maister/docs/INDEX.md` before you work, to see what\'s documented.'],
  ['the index line\'s valid form', /Verify it uses valid file reference format: @\.maister\/docs\/INDEX\.md \(with @ prefix, without backticks\)/g,
    'Verify it names the index in a plain read line: Read `.maister/docs/INDEX.md` before you work (a plain line asks nothing of the host, where an @ import is left as text)'],
  ['the index line\'s wrong forms', /Warn if using incorrect formats like `\.maister\/docs\/INDEX\.md` or `@\.maister\/docs\/INDEX\.md` \(backticks\)/g,
    'Warn if it uses an import such as @.maister/docs/INDEX.md, which omp leaves as plain text'],
  // the 2.x line
  ['the 2.x install line', /a terminal-driver run tells the user an install which\s+cannot run Node\.js 20 stays on the 2\.x line \(`\/plugin marketplace add SkillPanel\/maister#release\/2\.x`,\s+then `\/plugin install maister@maister-plugins-2x`\)/g,
    'a terminal-driver run tells the user to install Node.js 20 or newer, since no 2.x build of maister exists for oh-my-pi to stay on'],
];
const texts = new Map(files.map(file => [file, fs.readFileSync(file, 'utf8')]));
let bad = false;
for (const [name, pattern, replacement] of RULES) {
  let count = 0;
  for (const [file, text] of texts) {
    const next = text.replace(pattern, (...args) => { count += 1; return typeof replacement === 'function' ? replacement(...args) : replacement; });
    texts.set(file, next);
  }
  if (count === 0) { process.stderr.write(`build: the rewrite of ${name} found no text to rewrite; the source changed under it\n`); bad = true; }
}
for (const [file, text] of texts) fs.writeFileSync(file, text);
for (const [file, text] of texts) {
  for (const [what, pattern] of [['the Skill tool', /Skill\s+tool/], ['a <command-name> tag', /<command-name>/], ['a Claude Code plugin command', /\/plugin (?:install|uninstall|marketplace)/]]) {
    if (pattern.test(text)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} still names ${what}, which omp has none of\n`); bad = true; }
  }
}
process.exit(bad ? 1 : 0);
JS

# 5a. Agent dispatch and the web tools. omp has no Task tool: an agent is one
#    `task` tool call — agent the agent's bare name (a prefixed name is
#    refused), the task text the prompt, the model `dispatch-model --host=omp`
#    prints when the session allows per-call models — and the call returns at
#    once, so `wait` collects the reply before the next dispatch. omp loads the
#    agent's own definition when it dispatches by name, so no call points at a
#    definition file. `Explore`, a built-in with no definition of its own, is
#    agent `scout` with the task alone. The web tools are `web_search` and a
#    `read` on the URL. A rule whose text is missing stops the build.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = ['skills', 'agents', 'commands'].flatMap(dir => markdown(path.join(out, dir)));
const model = 'the model `dispatch-model --host=omp` printed, left off when it prints omit or the session does not allow per-call models, a `solutionSpace` line on how open the task is';
const EXPLORE = 'the `task` tool with agent `scout` and the task alone (the built-in scout agent has no definition)';
const SEARCH = 'web_search (if the session offers it)';
const RULES = [
  // a call block: Task tool header, subagent_type line, its other fields, prompt: |
  ['a Task-tool call block', /^([ \t]*)(?:Use )?Task [Tt]ool:\n([ \t]*)(- )?subagent_type: "maister:([a-z0-9-]+)"\n((?:(?:[ \t]+|- )[^\n]*\n)*?)([ \t]*)(- )?prompt: \|\n([ \t]+)/gm,
    (all, head, i1, b1, name, fields, i2, b2, body) => [
      `${head}Call the \`task\` tool with agent \`${name}\`, ${model}, and the task below; then call \`wait\` to collect the reply:`,
      `${i1}${b1 ?? ''}agent: "${name}"`,
      `${i2}${b2 ?? ''}task: |`,
      `${body}`,
    ].join('\n')],
  // Explore, a built-in agent type with no definition
  ['the analyzer\'s Explore launch', /Use the Task tool with `subagent_type="Explore"`/g, `Use ${EXPLORE}`],
  ['the product design\'s Explore fan-out', /through the Task tool with `subagent_type="Explore"`/g, `through ${EXPLORE}`],
  // the prose that names the Task tool or the type field
  ['init\'s note on agents', /Use the \*\*Task tool with `docs-operator` subagent\*\* \(subagent_type: `maister:docs-operator`\) for all docs-manager operations, and \*\*Task tool\*\* for project-analyzer\./g,
    'Use the **`task` tool** for the agent `docs-operator` in all docs-manager operations, and for project-analyzer.'],
  ['init\'s note on returning', /The Task tool returns control to this skill after completion/g, 'A `task` call returns at once: `wait` collects the reply and returns control to this skill after completion'],
  ['the audit command\'s action line', /Call the Task tool with subagent_type="maister:spec-auditor" NOW\./g, 'Call the `task` tool with agent `spec-auditor` NOW.'],
  ['the scanners\' launch', /Use the Task tool with `subagent_type: maister:standards-scanner` for each phase\./g, 'Use the `task` tool with agent `standards-scanner` for each phase.'],
  ['the implementer\'s input line', /\*\*Input\*\* \(via Task tool prompt\):/g, '**Input** (the `task` of the `task` call):'],
  ['the framework\'s delegation line', /Task tool for agents/g, 'the `task` tool for agents'],
  ['the agent step convention', /\| `agent:` step \| Task tool, passing the `model` and `effort` the `runs:` line prints beside the agent type;/g,
    '| `agent:` step | The `task` tool, agent the agent\'s bare name, passing the `model` the `runs:` line prints;'],
  ['the agent scheme', /An agent, through the host's Task tool/g, 'An agent, through the `task` tool'],
  ['the verbs note on the call', /copy its two values into the call's `model` and `effort` fields, beside `subagent_type`/g, 'copy its model into the call\'s `model` field, beside `agent`'],
  ['the verbs note on the call form', /on Codex always, first, the call form of an agent \(one `spawn_agent` call with no agent type, its `task_name`, `fork_turns`, model, reasoning effort and message\)/g,
    'on omp always, first, the call form of an agent (one `task` tool call, agent the agent\'s bare name, its model and its task, and the `wait` that collects the reply)'],
  ['a runner bullet', /`subagent_type: maister:([a-z0-9-]+)`(?:, `description: ([^`]*)`)?([;,])/g,
    (all, name, description, end) => `the \`task\` tool with agent \`${name}\` and a task${end}`],
  ['an agent named by its type field', /subagent_type:? `maister:([a-z0-9-]+)`/g, (all, name) => `the agent \`${name}\``],
  ['a dispatch through the Task tool', /\b(via|through|with)\s+(?:the\s+)?Task tool\b/g, 'through the `task` tool'],
  ['a dispatch using the Task tool', /\busing the Task tool\b/g, 'using the `task` tool'],
  // the background field, which the task tool does not take
  ['a runner\'s foreground bullet', /\*\*`run_in_background: false`, set explicitly on every host\.\*\*\s+Where the agent tool takes a\s+`mode` instead, the foreground one, never `background`\.\s+Left unset, the host may start the\s+runner in the background: the call returns at once, and the turn ends before the\s+(?:waves|loop)\s+do(?:es)?\.\s+If a host starts it in the background anyway, wait for its completion notice — never\s+run\s+`runner-step` while it still runs, and never end the turn there;/g,
    '**The call returns at once**: the `task` tool starts the agent and hands back a job; call `wait` to collect the reply before the next dispatch, and never run `runner-step` before the reply is in;'],
  ['a checklist\'s foreground line', /The runner dispatched with `run_in_background: false` and the `dispatch-model` values/g, 'The runner dispatched with the `dispatch-model` values and a `wait` after each call'],
  ['an implementer call\'s background field', /, `run_in_background: false`, and its/g, ', and its'],
  ['the verification runner\'s background field', /carries `run_in_background: false`\. A host that runs it in the\s+background anyway/g,
    'goes through the `task` tool, which returns at once and hands back a job: `wait` collects the reply. A host that runs it in the background anyway'],
  // the web tools
  ['WebSearch', /WebSearch/g, SEARCH],
  ['WebFetch', /WebFetch/g, 'a `read` on the URL'],
];
const texts = new Map(files.map(file => [file, fs.readFileSync(file, 'utf8')]));
let bad = false;
for (const [name, pattern, replacement] of RULES) {
  let count = 0;
  for (const [file, text] of texts) {
    const next = text.replace(pattern, (...args) => { count += 1; return typeof replacement === 'function' ? replacement(...args) : replacement; });
    texts.set(file, next);
  }
  if (count === 0) { process.stderr.write(`build: the rewrite of ${name} found no text to rewrite; the source changed under it\n`); bad = true; }
}
for (const [file, text] of texts) fs.writeFileSync(file, text);
for (const [file, text] of texts) {
  for (const [what, pattern] of [['the Task tool', /Task\s+[Tt]ool/], ['subagent_type', /subagent_type/], ['WebFetch or WebSearch', /WebFetch|WebSearch/], ['run_in_background', /run_in_background/]]) {
    if (pattern.test(text)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} still names ${what}, which omp has none of\n`); bad = true; }
  }
}
process.exit(bad ? 1 : 0);
JS

# 5b. An agent's skill preload. omp drops a Claude-dialect package's `skills:`
#     frontmatter (the manifest decides the dialect), so each entry becomes a
#     line after the frontmatter telling the agent to load that skill by its
#     `skill://` URI first. One naming no skill of the build stops it.
find "$OUT/agents" -name "*.md" | sort | while read f; do
  awk -v skills="$OUT/skills" -v file="agents/$(basename "$f")" '
    NR==1 && $0=="---" { fm=1; print; next }
    fm==1 && /^skills:[[:space:]]*$/ { list=1; next }
    fm==1 && list && /^[[:space:]]+-[[:space:]]+[A-Za-z0-9_-]+[[:space:]]*$/ {
      name=$2
      if (system("test -f \"" skills "/" name "/SKILL.md\"") != 0) {
        print "build: " file " preloads the skill " name ", which the build does not hold" > "/dev/stderr"; bad=1
      }
      preload[++n]=name
      next
    }
    fm==1 && $0=="---" {
      fm=2; list=0; print
      for (i = 1; i <= n; i++) {
        print ""
        print "**Load the skill you work from first.** On this host an agent preloads no skill: before anything else, load the skill `" preload[i] "` by reading `skill://" preload[i] "` and follow it."
      }
      next
    }
    fm==1 { list=0 }
    { print }
    END { exit bad }
  ' "$f" > "$f.tmp" && mv "$f.tmp" "$f" || { rm -f "$f.tmp"; exit 1; }
done

# 5c. Agent names. omp's `task` tool refuses a prefixed name — an agent is
#     dispatched by its bare definition name — so every `maister:<agent>` that
#     names an agent of this tree becomes the bare name. A skill reference is
#     left as it is: `maister:<skill>` is the skill's registered name on omp.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = ['skills', 'agents', 'commands'].flatMap(dir => markdown(path.join(out, dir)));
const agents = fs.readdirSync(path.join(out, 'agents'), { withFileTypes: true }).filter(entry => entry.isDirectory() || entry.name.endsWith('.md')).map(entry => entry.name.replace(/\.md$/, ''));
if (agents.length === 0) { process.stderr.write('build: agents/ holds no agent; the name rewrite has nothing to do\n'); process.exit(1); }
const NAMED = new RegExp(`maister:(${agents.join('|')})(?![\\w-])`, 'g');
let count = 0;
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const next = text.replace(NAMED, (all, name) => { count += 1; return name; });
  fs.writeFileSync(file, next);
  if (new RegExp(NAMED.source).test(next)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} still names an agent as maister:<name>, which omp's task tool refuses\n`); process.exit(1); }
}
if (count === 0) { process.stderr.write('build: no file names an agent as maister:<name>; the agent-name rewrite found no text to rewrite\n'); process.exit(1); }
JS

# 5d. Internal skills stay out of the person's listing. omp has no
#     `user-invocable` key; an unknown one is kept as metadata and the skill
#     still shows in the catalog, so `user-invocable: false` becomes
#     `hide: true` — hidden from the listing, still loadable by its
#     `skill://` URI, which is how the orchestrators reach them — and
#     `user-invocable: true` goes: every skill of the build is listing-visible
#     there anyway. A prose mention of the words is not a key and stays.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const HIDDEN = /^user-invocable: false$/m;
const SHOWN = /^user-invocable: true\r?\n/m;
const KEPT = /^user-invocable:/m;
let count = 0;
for (const entry of fs.readdirSync(path.join(out, 'skills'), { withFileTypes: true }).filter(entry => entry.isDirectory())) {
  const file = path.join(out, 'skills', entry.name, 'SKILL.md');
  if (!fs.existsSync(file)) continue;
  let text = fs.readFileSync(file, 'utf8');
  let touched = false;
  if (HIDDEN.test(text)) { text = text.replace(HIDDEN, 'hide: true'); touched = true; }
  if (SHOWN.test(text)) { text = text.replace(SHOWN, ''); touched = true; }
  if (!touched) continue;
  if (KEPT.test(text)) { process.stderr.write(`build: skills/${entry.name}/SKILL.md still holds a user-invocable line, which omp does not read\n`); process.exit(1); }
  fs.writeFileSync(file, text);
  count += 1;
}
if (count === 0) { process.stderr.write('build: no skill carries a user-invocable line; the hide rewrite found nothing to do\n'); process.exit(1); }
JS

# 5e. Plan without a plan-mode tool, asking for approval with the `ask` tool
#     (the passages and the refusal are platforms/lib.sh's).
rewrite_plan_mode "$OUT" ask "" omp

# 5f. The plugin root. An omp session's shell holds no plugin-root variable,
#     so a command naming ${CLAUDE_PLUGIN_ROOT} would name an empty one; it
#     names `<plugin root>` instead, which the reminder names. No .mjs is
#     rewritten: the runtime code finds the plugin from its own location.
if ! grep -rqF --include='*.md' '${CLAUDE_PLUGIN_ROOT}' "$OUT/skills" "$OUT/agents" "$OUT/commands"; then
  echo "build: no file names \${CLAUDE_PLUGIN_ROOT}; the plugin-root rewrite has nothing to rewrite" >&2
  exit 1
fi
find "$OUT/skills" "$OUT/agents" "$OUT/commands" -name "*.md" | while read f; do
  sedi 's/\${CLAUDE_PLUGIN_ROOT}/<plugin root>/g' "$f"
done
if grep -rln --include='*.md' 'CLAUDE_PLUGIN_ROOT' "$OUT/skills" "$OUT/agents" "$OUT/commands" >&2; then
  echo "build: the plugin-root variable survives in another spelling in the files above" >&2
  exit 1
fi

# 5g. Questions. omp's question tool is `ask`: one call takes one HTML <form>,
#     a question a fieldset named by its id and every option a radio of the
#     option's id as its value, so an answer comes back as the ids the engine
#     records, and the person can type an answer of their own on every
#     question, so no option is Other. Every AskUserQuestion becomes "the
#     `ask` tool", never the bare word. A skill, agent or command that asks
#     questions of its own — it names the tool outside the gate rule, asks a
#     multi-select or lays a question out as another tool's form — gets the
#     tool's shape after its frontmatter, with how a form is asked here.
#     Either finding nothing to change stops the build, and so does an
#     AskUserQuestion left.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = ['skills', 'agents', 'commands'].flatMap(dir => markdown(path.join(out, dir)));
const RULE = '**Questions on this host.** oh-my-pi\'s `ask` tool takes `{html}`: one HTML `<form>`, the session\'s to pass whole and never rebuild. '
  + 'Every gate and question set the engine prints is such a form: a `<fieldset>` a question, its `<legend>` the header, each option a radio of the option\'s id as its value — a checkbox group for a multi-select — the recommended one marked (Recommended) in its label and none checked, and the person can type an answer of their own on every question, so no option is Other. '
  + 'Where this file lays a question out as another tool\'s form, draw it the same way: one `<fieldset>` a question, every option a `<label>` wrapping its control, the values the ids the engine records, a single choice `required`, and nothing checked — omp submits a form\'s current values when nobody answers in time. '
  + 'The `ask` tool needs an interactive session: a print or scripted run has no `ask` at all — say what you would ask, in plain text, and end the turn. '
  + 'A call the engine prints is passed whole, as printed. A dismissed question or an empty answer is no answer: ask again (a call the engine printed, through the engine), then as plain text in your message, and end the turn; the person types the answer in the next turn.';
const RENAMES = [
  ['a counted call', /\b([Oo]ne|[Aa]n?|each page one) (multi-select )?`?AskUserQuestion`?(?: call)?/g,
    (all, article, multi) => `${article.replace(/^([Aa])n$/, '$1')} ${multi ?? ''}\`ask\` tool call`],
  ['an option-design title', /AskUserQuestion ([Oo])ption ([Dd])esign/g, (all, o, d) => `${o}ption ${d}esign for the \`ask\` tool`],
  // Capitalised where it opens a sentence, a line or a list item.
  ['the tool by name', /(?:\bthe )?`?AskUserQuestion`?/g, (all, at, text) => (/(?:^|\n[ \t]*(?:[-*][ \t]+)?|[.!?]\**[ \t]+)$/.test(text.slice(0, at)) ? 'The `ask` tool' : 'the `ask` tool')],
];
// The gate rule names the tool in every orchestrator's hand-off; it asks nothing of its own.
const GATE_RULE = /^\*\*`→ MANDATORY GATE`.*$/gm;
const counts = new Map(RENAMES.map(([name]) => [name, 0]));
let ruled = 0;
let bad = false;
for (const file of files) {
  let text = fs.readFileSync(file, 'utf8');
  for (const [name, pattern, replacement] of RENAMES) {
    text = text.replace(pattern, (...args) => { counts.set(name, counts.get(name) + 1); return typeof replacement === 'function' ? replacement(...args) : replacement; });
  }
  const own = text.replace(GATE_RULE, '');
  const front = /^---\n[\s\S]*?\n---\n/.exec(text);
  if (front && /`ask` tool|multi-select|requestedSchema|`oneOf`/i.test(own)) {
    text = `${front[0]}\n${RULE}\n${text.slice(front[0].length)}`;
    ruled += 1;
  }
  fs.writeFileSync(file, text);
}
for (const [name, count] of counts) {
  if (count === 0) { process.stderr.write(`build: the rewrite of AskUserQuestion as ${name} found no text to rewrite; the source changed under it\n`); bad = true; }
}
if (ruled === 0) { process.stderr.write('build: no skill, agent or command asks a question of its own; the rule of the question tool\'s shape found no file to go in\n'); bad = true; }
process.exit(bad ? 1 : 0);
JS
if grep -rln --include='*.md' -e 'AskUserQuestion' -e 'request_user_input' -e 'spawn_agent' -e '\$maister:' "$OUT/skills" "$OUT/agents" "$OUT/commands" >&2; then
  echo "build: another host's question or agent tool survives in the files above; omp asks with the ask tool and dispatches with the task tool" >&2
  exit 1
fi

# 5h. Skill URIs. omp registers a skill under its frontmatter `name` — the
#     prefixed `maister:<id>` for some skills, the bare id for others — and a
#     `skill://` read of any other name finds nothing. Every URI the prose
#     names is set to the name the skill's own file gives, whichever form the
#     source wrote; a placeholder (`[...]`, `<...>`) must open with `maister:`,
#     which every orchestrator's name does. A URI naming no skill of the build
#     stops it.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const byId = new Map();
for (const entry of fs.readdirSync(path.join(out, 'skills'), { withFileTypes: true }).filter(each => each.isDirectory())) {
  const file = path.join(out, 'skills', entry.name, 'SKILL.md');
  if (!fs.existsSync(file)) continue;
  const found = /^---\n(?:[^\n]*\n)*?name:[ \t]*["']?([^"'\n]+?)["']?[ \t]*\n/.exec(fs.readFileSync(file, 'utf8'));
  byId.set(entry.name, found ? found[1] : entry.name);
}
const names = new Set(byId.values());
const URI = /skill:\/\/([A-Za-z0-9:_\/\[\]<>-]+)/g;
let bad = false;
let count = 0;
for (const file of ['skills', 'agents', 'commands'].flatMap(dir => markdown(path.join(out, dir)))) {
  const where = path.relative(out, file).split(path.sep).join('/');
  const text = fs.readFileSync(file, 'utf8');
  const next = text.replace(URI, (all, ref) => {
    count += 1;
    if (/[[<]/.test(ref)) {
      if (!ref.startsWith('maister:')) { process.stderr.write(`build: ${where} names the placeholder URI ${all}, which names no skill as omp registers it\n`); bad = true; }
      return all;
    }
    if (names.has(ref)) return all;
    const id = ref.replace(/^maister[:/]/, '');
    if (byId.has(id)) return `skill://${byId.get(id)}`;
    process.stderr.write(`build: ${where} names ${all}, which no skill of the build is registered as\n`);
    bad = true;
    return all;
  });
  if (next !== text) fs.writeFileSync(file, next);
}
if (count === 0) { process.stderr.write('build: no file names a skill:// URI; the URI check has nothing to check\n'); bad = true; }
process.exit(bad ? 1 : 0);
JS

# 6. Ask the engine for omp's models: `dispatch-model --host=omp` answers with
#    the model a project's cell names, and a task call carries the effort only
#    when the session enables per-call effort, so where prose names the two
#    fields together the second goes. Either text missing stops the build.
for pattern in '--host=claude' '`model` and `effort`'; do
  if ! grep -rqF --include='*.md' -- "$pattern" "$OUT"; then
    echo "build: no file holds $pattern; the rewrite to oh-my-pi's has nothing to rewrite" >&2
    exit 1
  fi
done
find "$OUT" -name "*.md" | while read f; do
  sedi -e 's/--host=claude/--host=omp/g' -e 's/`model` and `effort`/`model` (a task call carries effort only when the session enables per-call effort)/g' "$f"
done

# 7. The extension module package.json names: omp loads it to wire the plugin's
#    hooks to its events. A build without it would install a plugin whose hooks
#    never run, so a missing module stops the build.
if [ ! -f "$ROOT/platforms/omp/extension.mjs" ]; then
  echo "build: platforms/omp/extension.mjs is missing; the tree would hold no module for omp to load" >&2
  exit 1
fi
cp "$ROOT/platforms/omp/extension.mjs" "$OUT/extension.mjs"

# The variant's own install surface, copied last: it is written for omp
# already, and no substitution applies to it.
cp "$ROOT/platforms/omp/README.md" "$OUT/README.md"

assert_libs
regenerate_interface

echo "Built oh-my-pi variant at $OUT"