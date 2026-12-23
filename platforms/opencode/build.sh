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
try { manifest = JSON.parse(fs.readFileSync(source, 'utf8')); } catch (error) { fail(`${source.split(path.sep).join('/')} is not a JSON manifest: ${error.message}`); }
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

# 3b. The reminder's text is opencode's: a `/maister:*` command loads its skill
#     with the skill tool, the gate rule asks with the `question` tool and names
#     no permission mode (opencode has permissions of its own), and an agent is
#     dispatched through the `subagent` tool on the model alone. The paragraph
#     naming the plugin root stays: opencode sets no plugin-root variable. The
#     source script is unchanged; a text that is missing stops the build.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
const REMINDER = [
  ["When any /maister:* command appears in the user's prompt, you MUST invoke it via the Skill tool as your FIRST action.",
    "When any /maister:* command appears in the user's prompt, you MUST load its skill with the skill tool as your FIRST action (the skill's id is the command's name after `maister:`), or follow the command's own text when it brings one."],
  ['you MUST invoke AskUserQuestion at every', 'you MUST invoke the `question` tool at every'],
  [' (auto / acceptEdits / bypassPermissions)', ''],
  ['dispatch it through the Task tool, on the model and effort the engine prints for it.', 'dispatch it through the `subagent` tool, on the model the engine prints for it.'],
];
const file = path.join(out, 'hooks', 'skill-invocation-reminder.mjs');
let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fail('hooks/skill-invocation-reminder.mjs is missing; an opencode session would start without the reminder');
for (const [from, to] of REMINDER) {
  if (text.split(from).length !== 2) fail(`the reminder does not hold "${from}" once; the source changed under the rewrite`);
  text = text.replace(from, () => to);
}
for (const [what, pattern] of [['AskUserQuestion', /AskUserQuestion/], ['the Skill tool', /Skill tool/], ['the Task tool', /Task tool/], ['a Claude Code permission mode', /acceptEdits|bypassPermissions/]]) {
  if (pattern.test(text)) fail(`the reminder still names ${what}, which opencode has none of`);
}
if (!text.includes('MAISTER PLUGIN ROOT')) fail('the reminder lost its plugin-root paragraph; an opencode session would have no plugin root');
fs.writeFileSync(file, text);
JS

# 4. The question picker, rendered for a tool without option previews
#    (render_plain_picker), and the passages marked for opencode in every skill
#    file and agent: Claude Code's are dropped, opencode's uncommented and the
#    other hosts' dropped (render_host_passages). They are rendered before the
#    prose rewrites, so each rewrite and its leftover check reads only the text
#    opencode keeps.
find "$OUT/skills" -name "*.md" | while read f; do
  render_plain_picker "$f"
done
find "$OUT/skills" "$OUT/agents" -name "*.md" | while read f; do
  render_host_passages opencode "$f"
done

# 5. The prose rewrites, each from text the source holds; a rewrite whose text
#    is missing stops the build, so a reworded source is never shipped half
#    rewritten, and a leftover check closes each group. A rule may span a line
#    break, so they run on whole files: every skill, agent and command, which
#    opencode keeps as commands.
#    - A Skill-tool invocation loads the skill by its id with opencode's skill
#      tool, and a `<command-name>` note goes: opencode registers the commands
#      itself and sends no such tag.
#    - CLAUDE.md is AGENTS.md, the instructions file opencode reads, and the
#      docs index is named in a plain read line; docs-manager's validation
#      accepts that line.
#    - The 2.x line: no 2.x build exists for opencode to stay on.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = ['skills', 'agents', 'commands'].flatMap(dir => markdown(path.join(out, dir)));
const load = (skill, cap = false) => `${cap ? 'Load' : 'load'} the skill \`${skill}\` with the skill tool`;
const RULES = [
  // the work command and the commands that delegate
  ['the work command\'s note', /The `<command-name>` tag refers to THIS command only — you MUST still use the Skill tool to invoke those other skills when instructed below\./g,
    'Where a step below names another skill, load it with the skill tool and follow it.'],
  ['a command\'s tag note', / The `<command-name>` tag refers to THIS command, not the target\./g, ''],
  ['the work command\'s routing step', /Use Skill tool to invoke appropriate orchestrator skill/g, 'Load the appropriate orchestrator skill with the skill tool'],
  ['the work command\'s routing heading', /\*\*Route using Skill tool:\*\*/g, '**Route by loading the orchestrator skill:**'],
  ['the work command\'s routing block', /^Use Skill tool:\n([ \t]*)skill: "maister:\[orchestrator-name\]"$/gm, (all, indent) => `Load the skill with the skill tool and follow it, with:\n${indent}skill: "[orchestrator-name]"`],
  ['the work command\'s start step', /with the Skill tool — `maister:<type>`/g, 'by loading the skill with the skill tool — `<type>`'],
  ['the work command\'s orchestrator line', /routes to the appropriate orchestrator via Skill tool:/g, 'routes to the appropriate orchestrator by loading its skill with the skill tool:'],
  ['the work command\'s loading line', /Uses Skill tool for immediate orchestrator loading/g, 'Loads the orchestrator skill with the skill tool at once'],
  // invocations naming the skill
  ['an invocation through the Skill tool', /\b([Ii])nvoke (?:the )?`(?:maister:)?([a-z0-9-]+)`(?: skill)?\s+(?:with|via|through)\s+(?:the\s+)?Skill\s+tool(\s+and(?=\s))?/g,
    (all, i, skill, and) => `${load(skill, i === 'I')}${and ? ', with' : ' and follow it'}`],
  ['a run through the Skill tool', /\b([Rr])un(s?) (?:the )?`(?:maister:)?([a-z0-9-]+)`(?: skill)?\s+(?:with|through)\s+the\s+Skill\s+tool/g,
    (all, r, s, skill) => `${r === 'R' ? 'Load' : 'load'}${s} the skill \`${skill}\` with the skill tool and follow${s} it`],
  ['an inline call through the Skill tool', /as\s+one\s+inline\s+call\s+of\s+the\s+`maister:([a-z0-9-]+)`\s+skill\s+through\s+the\s+Skill\s+tool/g,
    (all, skill) => `by loading the skill \`${skill}\` with the skill tool and following it once, inline`],
  ['a hand-off named with the Skill tool', /\(Skill tool,\s+`maister:([a-z0-9-]+)`\)/g,
    (all, skill) => `(the skill tool, the skill \`${skill}\`)`],
  ['init\'s note on skills', /Use the \*\*Skill tool\*\* only for/g, 'Use the **skill tool** only for'],
  ['init\'s note on returning', /; the Skill tool does not\./g, '; a skill loaded with the skill tool does not.'],
  ['the instructions template\'s invocation line', /command is invoked, execute it via the Skill tool immediately/g, 'command is invoked, load its skill with the skill tool immediately'],
  ['the skill step convention', /\| `skill:` step \| Skill tool, given/g, '| `skill:` step | The skill tool, given'],
  ['the skill scheme', /A skill, through the host's Skill tool/g, 'A skill, through the host\'s skill tool'],
  ['the framework\'s delegation line', /\*\*Delegation\*\*: Skill tool for skills,/g, '**Delegation**: the skill tool for skills,'],
  // the instructions file and the docs index
  ['the extractor\'s instructions files', /\*\*CLAUDE\.md\*\* \/ `\.claude\/CLAUDE\.md`/g, '**AGENTS.md**'],
  ['the instructions file', /(?:\.claude\/)?CLAUDE\.md/g, 'AGENTS.md'],
  ['the index import', /Read @\.maister\/docs\/INDEX\.md to see what's documented\./g, 'Read `.maister/docs/INDEX.md` before you work, to see what\'s documented.'],
  ['the index line\'s valid form', /Verify it uses valid file reference format: @\.maister\/docs\/INDEX\.md \(with @ prefix, without backticks\)/g,
    'Verify it names the index in a plain read line: Read `.maister/docs/INDEX.md` before you work (a plain line asks nothing of the host, where an @ import may be left as text)'],
  ['the index line\'s wrong forms', /Warn if using incorrect formats like `\.maister\/docs\/INDEX\.md` or `@\.maister\/docs\/INDEX\.md` \(backticks\)/g,
    'Warn if it uses an import such as @.maister/docs/INDEX.md, which opencode may leave as plain text'],
  // the 2.x line
  ['the 2.x install line', /a terminal-driver run tells the user an install which\s+cannot run Node\.js 20 stays on the 2\.x line \(`\/plugin marketplace add SkillPanel\/maister#release\/2\.x`,\s+then `\/plugin install maister@maister-plugins-2x`\)/g,
    'a terminal-driver run tells the user to install Node.js 20 or newer, since no 2.x build of maister exists for opencode to stay on'],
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
  for (const [what, pattern] of [['the Skill tool', /Skill\s+tool/], ['a <command-name> tag', /<command-name>/], ['a Claude Code plugin command', /\/plugin (?:install|uninstall|marketplace)/], ['CLAUDE.md', /CLAUDE\.md/]]) {
    if (pattern.test(text)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} still names ${what}, which opencode has none of\n`); bad = true; }
  }
}
process.exit(bad ? 1 : 0);
JS

# 5a. Skill names. opencode's skill tool loads a skill by its id, the folder's
#     name (`research`), and refuses `maister:research`, so every other
#     `maister:<name>` that names a skill folder and is not a typed
#     `/maister:<name>` command becomes `<name>`, as the Copilot build's third
#     form does. A skill's frontmatter `name:` keeps its prefix: it is the
#     name opencode shows. Agents keep theirs: the engine names them so.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = ['skills', 'agents', 'commands'].flatMap(dir => markdown(path.join(out, dir)));
const skills = fs.readdirSync(path.join(out, 'skills'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
const NAMED = new RegExp(`(?<![/\\w-])maister:(${skills.join('|')})(?![\\w-])`, 'g');
const FRONT_NAME = /^name: maister:/;
let count = 0;
let bad = false;
for (const file of files) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  let front = lines[0] === '---' ? 1 : 0;
  const next = lines.map((line, index) => {
    if (front === 1 && index > 0 && line === '---') { front = 2; return line; }
    if (front === 1 && FRONT_NAME.test(line)) return line;
    return line.replace(NAMED, (all, name) => { count += 1; return name; });
  });
  fs.writeFileSync(file, next.join('\n'));
  next.forEach((line, index) => {
    if (FRONT_NAME.test(line) && index > 0) return;
    if (new RegExp(NAMED.source).test(line)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')}:${index + 1} still names a skill as maister:<name>, which opencode's skill tool refuses\n`); bad = true; }
  });
}
if (count === 0) { process.stderr.write('build: no file names a skill as maister:<name>; the skill-name rewrite found no text to rewrite\n'); bad = true; }
process.exit(bad ? 1 : 0);
JS

# 5b. An agent's skill preload. opencode dispatches a maister agent as a
#     general subagent pointed at its definition, which preloads nothing, so
#     each entry of a frontmatter `skills:` list becomes a line after the
#     frontmatter telling the agent to load that skill with the skill tool
#     first. One naming no skill of the build stops it.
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
        print "**Load the skill you work from first.** On this host an agent preloads no skill: before anything else, load the skill `" preload[i] "` with the skill tool and follow it."
      }
      next
    }
    fm==1 { list=0 }
    { print }
    END { exit bad }
  ' "$f" > "$f.tmp" && mv "$f.tmp" "$f" || { rm -f "$f.tmp"; exit 1; }
done

# 5c. Agent dispatch and web tools.
#    - opencode has no Task tool and no maister agent types: an agent is one
#      `subagent` tool call, agent `general`, a short `description`, the
#      `model` `dispatch-model --host=opencode` prints when the project's cell
#      names one, and a `prompt` that opens by pointing at the agent's
#      definition, as the engine prints the same call. Its reply arrives as a
#      later message, so the session ends the turn after the call. `Explore`,
#      a built-in with no definition, is agent `explore` with the prompt alone.
#      The tool takes no background field, so every sentence that sets one
#      loses it.
#    - WebFetch is opencode's `webfetch`, and WebSearch its `websearch`, which a
#      session may not offer.
#    A rule whose text is missing stops the build, as in step 5.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = ['skills', 'agents', 'commands'].flatMap(dir => markdown(path.join(out, dir)));
const opening = name => `Read the agent definition at <plugin root>/agents/${name}.md and act as that agent.`;
const defined = name => `the agent defined at \`<plugin root>/agents/${name}.md\``;
const EXPLORE = 'the `subagent` tool with agent `explore` and the prompt alone (the built-in explore agent has no definition)';
const SEARCH = 'websearch (if the session offers it)';
const RULES = [
  // a call block: Task tool header, subagent_type line, its other fields, prompt: |
  ['a Task-tool call block', /^([ \t]*)(?:Use )?Task [Tt]ool:\n([ \t]*)(- )?subagent_type: "maister:([a-z0-9-]+)"\n((?:(?:[ \t]+|- )[^\n]*\n)*?)([ \t]*)(- )?prompt: \|\n([ \t]+)/gm,
    (all, head, i1, b1, name, fields, i2, b2, body) => {
      const description = /description: "?([^"\n]*?)"?$/m.exec(fields)?.[1] || `Run ${name} agent`;
      return [
        `${head}Call the \`subagent\` tool with agent \`general\` and the \`model\` that \`dispatch-model --host=opencode\` printed, left off when it prints none; then end the turn: the reply arrives as a later message:`,
        `${i1}${b1 ?? ''}agent: "general"`,
        `${i1}${b1 ?? ''}description: "${description}"`,
        `${i2}${b2 ?? ''}prompt: |`,
        `${body}${opening(name)}`,
        `${body}`,
      ].join('\n');
    }],
  // Explore, a built-in agent type with no definition
  ['the analyzer\'s Explore launch', /Use the Task tool with `subagent_type="Explore"`/g, `Use ${EXPLORE}`],
  ['the product design\'s Explore fan-out', /through the Task tool with `subagent_type="Explore"`/g, `through ${EXPLORE}`],
  // the prose that names the Task tool or the type field
  ['init\'s note on agents', /Use the \*\*Task tool with `docs-operator` subagent\*\* \(subagent_type: `maister:docs-operator`\) for all docs-manager operations, and \*\*Task tool\*\* for project-analyzer\./g,
    `Use the **\`subagent\` tool** for ${defined('docs-operator')} in all docs-manager operations, and for project-analyzer.`],
  ['init\'s note on returning', /The Task tool returns control to this skill after completion/g, 'A `subagent` call\'s reply, which arrives as a later message, returns control to this skill after completion'],
  ['the audit command\'s action line', /Call the Task tool with subagent_type="maister:spec-auditor" NOW\./g, `Call the \`subagent\` tool for ${defined('spec-auditor')} NOW.`],
  ['the scanners\' launch', /Use the Task tool with `subagent_type: maister:standards-scanner` for each phase\./g, `Use the \`subagent\` tool for ${defined('standards-scanner')}, once per phase.`],
  ['the implementer\'s input line', /\*\*Input\*\* \(via Task tool prompt\):/g, '**Input** (the `prompt` of the `subagent` call, after the line that names this definition):'],
  ['the framework\'s delegation line', /Task tool for agents/g, 'the `subagent` tool for agents'],
  ['the agent step convention', /\| `agent:` step \| Task tool, passing the `model` and `effort` the `runs:` line prints beside the agent type;/g,
    '| `agent:` step | The `subagent` tool, agent `general`, passing the `model` the `runs:` line prints;'],
  ['the agent scheme', /An agent, through the host's Task tool/g, 'An agent, through the `subagent` tool'],
  ['the verbs note on the call', /copy its two values into the call's `model` and `effort` fields, beside `subagent_type`/g, 'copy its model into the call\'s `model` field, beside `agent`'],
  ['the verbs note on the call form', /on Codex always, first, the call form of an agent \(one `spawn_agent` call with no agent type, its `task_name`, `fork_turns`, model, reasoning effort and message\)/g,
    'on opencode always, first, the call form of an agent (one `subagent` tool call, agent `general`, its description, model and prompt, and the end of the turn after it)'],
  ['a runner bullet', /`subagent_type: maister:([a-z0-9-]+)`(?:, `description: ([^`]*)`)?([;,])/g,
    (all, name, description, end) => `the \`subagent\` tool with agent \`general\`, \`description: ${description || `Run ${name} agent`}\` and a \`prompt\` that opens \`${opening(name)}\` before the prompt${end}`],
  ['an agent named by its type field', /subagent_type:? `maister:([a-z0-9-]+)`/g, (all, name) => defined(name)],
  ['a dispatch through the Task tool', /\b(via|through|with)\s+(?:the\s+)?Task tool\b/g, 'through the `subagent` tool'],
  ['a dispatch using the Task tool', /\busing the Task tool\b/g, 'using the `subagent` tool'],
  // the background field, which the subagent tool does not take
  ['a runner\'s foreground bullet', /\*\*`run_in_background: false`, set explicitly on every host\.\*\*\s+Where the agent tool takes a\s+`mode` instead, the foreground one, never `background`\.\s+Left unset, the host may start the\s+runner in the background: the call returns at once, and the turn ends before the\s+(?:waves|loop)\s+do(?:es)?\.\s+If a host starts it in the background anyway, wait for its completion notice — never\s+run\s+`runner-step` while it still runs, and never end the turn there;/g,
    '**No background field**: the `subagent` tool takes none. Its reply arrives as a later message: end the turn after the call, and never run `runner-step` before the reply is in;'],
  ['a checklist\'s foreground line', /The runner dispatched with `run_in_background: false` and the `dispatch-model` values/g, 'The runner dispatched with no background field and the `dispatch-model` values'],
  ['an implementer call\'s background field', /, `run_in_background: false`, and its/g, ', and its'],
  ['the verification runner\'s background field', /carries `run_in_background: false`\. A host that runs it in the\s+background anyway/g,
    'goes through the `subagent` tool, which takes no background field; its reply arrives as a later message. A host that runs it in the background anyway'],
  // the web tools
  ['WebSearch', /WebSearch/g, SEARCH],
  ['WebFetch', /WebFetch/g, 'webfetch'],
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
    if (pattern.test(text)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} still names ${what}, which opencode has none of\n`); bad = true; }
  }
}
process.exit(bad ? 1 : 0);
JS

# 5d. Plan without a plan-mode tool, asking for approval with opencode's
#     question tool (the passages and the refusal are platforms/lib.sh's).
rewrite_plan_mode "$OUT" question "" opencode

# 5e. The plugin root. An opencode session's shell holds no plugin-root
#     variable, so a command naming ${CLAUDE_PLUGIN_ROOT} would name an empty
#     one; it names `<plugin root>` instead, which the reminder names. No .mjs
#     is rewritten: the runtime code finds the plugin from its own location.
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

# 5f. Questions. opencode's question tool is `question`: one call takes any
#     number of questions, each with options of its own and a multi-select
#     flag, and offers a typed answer on every question itself. Every
#     AskUserQuestion becomes "the `question` tool", never the bare word. A
#     skill, agent or command that asks questions of its own — it names the
#     tool outside the gate rule, asks a multi-select or lays a question out as
#     another tool's form — gets the tool's shape after its frontmatter, with
#     how a form is asked here. Either finding nothing to change stops the
#     build, and so does an AskUserQuestion left.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = ['skills', 'agents', 'commands'].flatMap(dir => markdown(path.join(out, dir)));
const RULE = '**Questions on this host.** opencode\'s `question` tool takes `{questions: [{header, question, options: [{label, description}], multiple}]}`: '
  + 'one call holds as many questions as it needs, each with options of its own, the recommended option first with its label ending `(Recommended)`, a header of 30 characters or fewer and labels of a few words. '
  + 'opencode offers a typed answer on every question itself, so no option is Other. '
  + 'Where this file lays a question out as a form, ask it this way: its properties are the call\'s questions, in order, each `oneOf` or `anyOf` entry an option, its title the label, '
  + 'an `array` property a question with `multiple: true`, and a free-text property asked as typed text after the call. '
  + 'A call the engine prints is passed whole, as printed. A dismissed question or an empty answer is no answer: ask again (a call the engine printed, through the engine), then as plain text in your message, and end the turn; the person types the answer in the next turn.';
const RENAMES = [
  ['a counted call', /\b([Oo]ne|[Aa]n?|each page one) (multi-select )?`?AskUserQuestion`?(?: call)?/g,
    (all, article, multi) => `${article.replace(/^([Aa])n$/, '$1')} ${multi ?? ''}\`question\` tool call`],
  ['an option-design title', /AskUserQuestion ([Oo])ption ([Dd])esign/g, (all, o, d) => `${o}ption ${d}esign for the \`question\` tool`],
  // Capitalised where it opens a sentence, a line or a list item.
  ['the tool by name', /(?:\bthe )?`?AskUserQuestion`?/g, (all, at, text) => (/(?:^|\n[ \t]*(?:[-*][ \t]+)?|[.!?]\**[ \t]+)$/.test(text.slice(0, at)) ? 'The `question` tool' : 'the `question` tool')],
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
  if (front && /`question` tool|multi-select|requestedSchema|`oneOf`/i.test(own)) {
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
  echo "build: another host's question or agent tool survives in the files above; opencode asks with the question tool and dispatches with the subagent tool" >&2
  exit 1
fi

# 6. Ask the engine for opencode's models: `dispatch-model --host=opencode`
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

# 7. The plugin module package.json names: opencode loads it to register the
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
