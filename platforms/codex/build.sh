#!/bin/bash
# Builds the Codex copy of the plugin from plugins/maister.
#   usage: build.sh [--out DIR] [--baseline FILE] [--require-baseline]
#   --out DIR           where the build goes (default dist/codex); replaced whole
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

OUT_ARG="$ROOT/dist/codex"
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

# A Codex build is the folder holding .codex-plugin/plugin.json; the guards
# replace no other non-empty folder.
guard_output .codex-plugin/plugin.json

take_baseline

rm -rf "$OUT"
cp -r "$CORE" "$OUT"
strip_crlf "$OUT"

# What Codex cannot run is dropped:
#   - display.mjs is a Claude Code hooks module (Codex loads no modules), so it
#     goes with its state contract, the API declarations and the tsconfig.json
#     Claude Code lays beside a plugin it loads from a folder;
#   - post-compact-reminder.mjs: Codex starts no session after a compaction,
#     and its PostCompact hook cannot add context;
#   - edition-check.mjs: it reads Claude Code's settings;
#   - hooks/hooks.json: Codex runs no exec-form entry (it drops `args`), so the
#     source's registrations would load and never run.
# The variant's own hooks file takes its place: each hook a shell string that
# starts Node on its script under ${PLUGIN_ROOT}, the one tree whose hooks are
# not in the exec form. It registers the session-start reminder, the guard on
# Bash, and the hand-over and the outcome on request_user_input, and nothing
# else. The manifest names a hooks file only when the build ships one.
rm -rf "$OUT/types" "$OUT/.claude-plugin/types" "$OUT/tsconfig.json" \
  "$OUT/hooks/display.mjs" "$OUT/hooks/post-compact-reminder.mjs" "$OUT/hooks/edition-check.mjs" \
  "$OUT/hooks/hooks.json"
cp "$ROOT/platforms/codex/hooks.json" "$OUT/hooks/hooks.json"

# 1. The manifest. Codex reads .codex-plugin/plugin.json, written here from the
#    source manifest as JSON: the name (which must stay `maister`, the prefix a
#    person types after `$`), the version (Codex refuses one outside ASCII
#    letters, digits, `.`, `+`, `_` and `-`), the description naming Codex, the
#    skills folder, the hooks file when there is one, and the display name.
#    .claude-plugin/ goes: the engine reads the plugin's name from either
#    manifest, and a tree holding both lets Codex migrate commands of its own.
node - "$CORE/.claude-plugin/plugin.json" "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const [source, out] = process.argv.slice(2);
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
let manifest;
try { manifest = JSON.parse(fs.readFileSync(source, 'utf8')); } catch (error) { fail(`${source} is not a JSON manifest: ${error.message}`); }
if (manifest.name !== 'maister') fail(`the source manifest is named '${manifest.name}', not 'maister'; Codex would list its skills under another prefix`);
if (typeof manifest.version !== 'string' || !/^[A-Za-z0-9.+_-]+$/.test(manifest.version)) {
  fail(`the source manifest's version '${manifest.version}' holds a character Codex refuses; only ASCII letters, digits, '.', '+', '_' and '-' are allowed`);
}
if (typeof manifest.description !== 'string' || !manifest.description.includes('for Claude Code')) {
  fail(`the source manifest's description does not say 'for Claude Code'; the build cannot name Codex in its place`);
}
const codex = {
  name: manifest.name,
  version: manifest.version,
  description: manifest.description.replace('for Claude Code', 'for Codex'),
  ...Object.fromEntries(['author', 'license', 'repository', 'homepage', 'keywords'].filter(key => key in manifest).map(key => [key, manifest[key]])),
  skills: './skills/',
  ...(fs.existsSync(path.join(out, 'hooks/hooks.json')) ? { hooks: './hooks/hooks.json' } : {}),
  interface: { displayName: 'Maister' },
};
fs.mkdirSync(path.join(out, '.codex-plugin'), { recursive: true });
fs.writeFileSync(path.join(out, '.codex-plugin/plugin.json'), `${JSON.stringify(codex, null, 2)}\n`);
JS
rm -rf "$OUT/.claude-plugin"

# 2. Strip the plugin prefix from skill and command names: Codex lists a
#    plugin's skills as `<plugin>:<name>` itself, so `name: maister:foo` would
#    be listed as maister:maister:foo.
sedi_md "$OUT/skills" "$OUT/commands" -- 's/^name: maister:/name: /'

# 3. Commands become skills. A Codex plugin ships no slash commands, and a
#    commands/ folder left in the tree is migrated by Codex into duplicate
#    skills of its own, so each command moves to skills/<name>/SKILL.md (its
#    frontmatter is already a skill's: a name and a description) and the folder
#    goes. Wording that only fits a command reads as a skill's; any `<command-name>`
#    left stops the build.
for f in "$OUT"/commands/*.md; do
  name="$(basename "$f" .md)"
  if [ -e "$OUT/skills/$name" ]; then
    echo "build: the command $name has the name of a skill; turning it into one would replace that skill" >&2
    exit 1
  fi
  mkdir "$OUT/skills/$name"
  mv "$f" "$OUT/skills/$name/SKILL.md"
  sedi \
    -e 's/ The `<command-name>` tag refers to THIS command, not the target\.//' \
    -e 's/ALWAYS execute when invoked via slash command\./ALWAYS execute when invoked by name./' \
    -e 's/This command/This skill/g' \
    -e 's/this command/this skill/g' \
    "$OUT/skills/$name/SKILL.md"
done
rmdir "$OUT/commands"

# 4. A person types a plugin skill as `$maister:<name>`, in the terminal and
#    in `codex exec`, so every `/maister:<name>` becomes that. Every other
#    `maister:<name>` stays as written: Codex lists the plugin's skills under
#    that prefix, and the agent prose names the definition files.
#    A workflow definition prints its option texts to the person, so it is
#    rewritten too.
sedi_md "$OUT" -- 's#/maister:#$maister:#g'
sedi -e 's#/maister:#$maister:#g' "$OUT"/skills/workflow-engine/workflows/*.yml
if grep -rln --include='*.md' --include='*.yml' '/maister:' "$OUT" >&2; then
  echo "build: a /maister: command survives the rewrite in the files above; Codex has no plugin slash commands" >&2
  exit 1
fi

# 5. The prose rewrites, each from text the source holds; a rewrite whose text
#    is missing stops the build, so a reworded source is never shipped half
#    rewritten. A rule may span a line break, so they run on whole files.
#    - A Skill-tool invocation reads the skill: Codex has no Skill tool, and one
#      skill loads another by reading its SKILL.md, two levels under the plugin
#      root the model knows from the skill's own listed path.
#    - CLAUDE.md is AGENTS.md, the only instructions file Codex reads, and the
#      docs index is named in a plain read line: Codex leaves an @ import in
#      AGENTS.md as text. docs-manager's validation accepts that line.
#    - The 2.x line: no 2.x build exists for Codex to stay on.
#    - The internal skills (`user-invocable: false`, which Codex does not
#      honour) say in their description that a person never starts them.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = [...markdown(path.join(out, 'skills')), ...markdown(path.join(out, 'agents'))];
const read = (skill, cap = false) => `${cap ? 'Read' : 'read'} \`<plugin root>/skills/${skill}/SKILL.md\` and follow it (the skill \`maister:${skill}\`)`;
const RULES = [
  // the work skill, once a command
  ['the work skill\'s note', /The `<command-name>` tag refers to THIS command only — you MUST still use the Skill tool to invoke those other skills when instructed below\./g,
    'Where a step below names another skill, read its `SKILL.md` under `<plugin root>/skills/` and follow it.'],
  ['the work skill\'s routing step', /Use Skill tool to invoke appropriate orchestrator skill/g, 'Read and follow the appropriate orchestrator skill\'s `SKILL.md`'],
  ['the work skill\'s routing heading', /\*\*Route using Skill tool:\*\*/g, '**Route by reading the orchestrator skill:**'],
  ['the work skill\'s routing block', /^Use Skill tool:$/gm, 'Read <plugin root>/skills/[orchestrator-name]/SKILL.md and follow it, with:'],
  ['the work skill\'s start step', /with the Skill tool — `maister:<type>`/g, 'by reading the skill\'s `SKILL.md` under `<plugin root>/skills/` and following it — `maister:<type>`'],
  ['the work skill\'s orchestrator line', /routes to the appropriate orchestrator via Skill tool:/g, 'routes to the appropriate orchestrator by reading its skill:'],
  ['the work skill\'s loading line', /Uses Skill tool for immediate orchestrator loading/g, 'Reads the orchestrator skill\'s `SKILL.md` for immediate loading'],
  // invocations naming the skill
  ['an invocation through the Skill tool', /\b([Ii])nvoke (?:the )?`(?:maister:)?([a-z0-9-]+)`(?: skill)?\s+(?:with|via|through)\s+(?:the\s+)?Skill\s+tool(\s+and(?=\s))?/g,
    (all, i, skill, and) => `${read(skill, i === 'I')}${and ? ', with' : ''}`],
  ['a run through the Skill tool', /\b([Rr])un(s?) (?:the )?`(?:maister:)?([a-z0-9-]+)`(?: skill)?\s+(?:with|through)\s+the\s+Skill\s+tool/g,
    (all, r, s, skill) => `${r === 'R' ? 'Read' : 'read'}${s} \`<plugin root>/skills/${skill}/SKILL.md\` and follow${s} it (the skill \`maister:${skill}\`)`],
  ['an inline call through the Skill tool', /as\s+one\s+inline\s+call\s+of\s+the\s+`maister:([a-z0-9-]+)`\s+skill\s+through\s+the\s+Skill\s+tool/g,
    (all, skill) => `by reading \`<plugin root>/skills/${skill}/SKILL.md\` and following it once, inline (the skill \`maister:${skill}\`)`],
  ['a hand-off named with the Skill tool', /\(Skill tool,\s+`maister:([a-z0-9-]+)`\)/g,
    (all, skill) => `(read \`<plugin root>/skills/${skill}/SKILL.md\` and follow it, the skill \`maister:${skill}\`)`],
  ['init\'s note on skills', /Use the \*\*Skill tool\*\* only for/g, 'Read and follow a skill\'s `SKILL.md` only for'],
  ['init\'s note on returning', /; the Skill tool does not\./g, '; a skill you read and follow does not.'],
  ['the instructions template\'s invocation line', /command is invoked, execute it via the Skill tool immediately/g, 'skill is invoked, read its `SKILL.md` and follow it immediately'],
  ['the skill step convention', /\| `skill:` step \| Skill tool, given/g, '| `skill:` step | Read the skill\'s `SKILL.md` under `<plugin root>/skills/` and follow it, given'],
  ['the skill scheme', /A skill, through the host's Skill tool/g, 'A skill, read from its `SKILL.md` and followed'],
  ['the framework\'s delegation line', /\*\*Delegation\*\*: Skill tool for skills,/g, '**Delegation**: a skill read from its `SKILL.md` for skills,'],
  // the instructions file and the docs index
  ['the extractor\'s instructions files', /\*\*CLAUDE\.md\*\* \/ `\.claude\/CLAUDE\.md`/g, '**AGENTS.md**'],
  ['the instructions file', /(?:\.claude\/)?CLAUDE\.md/g, 'AGENTS.md'],
  ['the index import', /Read @\.maister\/docs\/INDEX\.md to see what's documented\./g, 'Read `.maister/docs/INDEX.md` before you work, to see what\'s documented.'],
  ['the index line\'s valid form', /Verify it uses valid file reference format: @\.maister\/docs\/INDEX\.md \(with @ prefix, without backticks\)/g,
    'Verify it names the index in a plain read line: Read `.maister/docs/INDEX.md` before you work (Codex never expands an @ import in AGENTS.md)'],
  ['the index line\'s wrong forms', /Warn if using incorrect formats like `\.maister\/docs\/INDEX\.md` or `@\.maister\/docs\/INDEX\.md` \(backticks\)/g,
    'Warn if it uses an import such as @.maister/docs/INDEX.md, which Codex leaves as plain text'],
  // the 2.x line
  ['the 2.x install line', /a terminal-driver run tells the user an install which\s+cannot run Node\.js 20 stays on the 2\.x line \(`\/plugin marketplace add SkillPanel\/maister#release\/2\.x`,\s+then `\/plugin install maister@maister-plugins-2x`\)/g,
    'a terminal-driver run tells the user to install Node.js 20 or newer, since no 2.x build of maister exists for Codex to stay on'],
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
const INTERNAL = 'Internal to Maister\'s workflows, never started by a person. ';
let internal = 0;
for (const [file, text] of texts) {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!front || !/^user-invocable: false$/m.test(front[1])) continue;
  const at = front[1].search(/^description: /m);
  if (at < 0) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} is internal and has no description line to say so in\n`); bad = true; continue; }
  const start = 4 + at + 'description: '.length;
  texts.set(file, text.slice(0, start) + INTERNAL + text.slice(start));
  internal += 1;
}
if (internal === 0) { process.stderr.write('build: no skill is marked user-invocable: false; the internal skills cannot be named\n'); bad = true; }
for (const [file, text] of texts) fs.writeFileSync(file, text);
for (const [file, text] of texts) {
  for (const [what, pattern] of [['the Skill tool', /Skill\s+tool/], ['a <command-name> tag', /<command-name>/], ['a Claude Code plugin command', /\/plugin (?:install|uninstall|marketplace)/]]) {
    if (pattern.test(text)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} still names ${what}, which Codex has none of\n`); bad = true; }
  }
}
process.exit(bad ? 1 : 0);
JS

# 5b. An agent's skill preload. Codex dispatches a maister agent as a general
#     subagent pointed at its definition, which preloads nothing, so each
#     entry of a frontmatter `skills:` list becomes a line after the
#     frontmatter telling the agent to read that skill first. One naming no
#     skill of the build stops it.
find "$OUT/agents" -name "*.md" | sort | while read f; do
  awk -v skills="$OUT/skills" -v file="$f" '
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
        print "**Read the skill you work from first.** On this host an agent preloads no skill: before anything else, read `<plugin root>/skills/" preload[i] "/SKILL.md` and follow it (the skill `maister:" preload[i] "`)."
      }
      next
    }
    fm==1 { list=0 }
    { print }
    END { exit bad }
  ' "$f" > "$f.tmp" && mv "$f.tmp" "$f" || { rm -f "$f.tmp"; exit 1; }
done

# 5c. Agent dispatch, plan mode and web tools.
#    - Codex has no Task tool and no agent types: an agent is one `spawn_agent`
#      call with no agent type, its `task_name` the agent's name with each dash
#      an underscore, `fork_turns` `none`, the `model` and `reasoning_effort`
#      `dispatch-model --host=codex` prints, and a `message` that opens by
#      pointing at the agent's definition, as the engine prints the same call
#      (dispatch-model.mjs `codexAgent`, node-brief.mjs `CODEX_ROW`). There is
#      no allowlist step: Codex nests agents to depth 2. `Explore`, a built-in
#      with no definition, is the same call with the prompt alone.
#      `spawn_agent` takes no `run_in_background`, and a field it does not
#      take fails the call, so every sentence that sets it loses it.
#    - Codex has no plan-mode tool either: quick-plan and quick-bugfix draft the
#      plan without editing and ask for approval with `request_user_input`
#      (rewrite_plan_mode).
#    - WebFetch and WebSearch are "a web tool if the session offers one": the
#      network is off in Codex's default sandbox, and a session may offer none.
#    A rule whose text is missing stops the build, as in step 5.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = [...markdown(path.join(out, 'skills')), ...markdown(path.join(out, 'agents'))];
const underscored = name => name.replace(/-/g, '_');
const opening = name => `Read the agent definition at <plugin root>/agents/${name}.md and act as that agent.`;
const WEB = 'a web tool if the session offers one';
const SANDBOX = 'the network is off in the default sandbox';
const EXPLORE = '`spawn_agent` with no agent type, `task_name: explore` and the prompt alone as the `message` (the built-in `Explore` has no definition)';
const RULES = [
  // a call block: Task tool header, subagent_type line, prompt: |
  ['a Task-tool call block', /^([ \t]*)(?:Use )?Task [Tt]ool:\n([ \t]*)(- )?subagent_type: "maister:([a-z0-9-]+)"\n(?:(?:[ \t]+|- )[^\n]*\n)*?([ \t]*)(- )?prompt: \|\n([ \t]+)/gm,
    (all, head, i1, b1, name, i2, b2, body) => [
      `${head}Call \`spawn_agent\` with no agent type, with the \`model\` and \`reasoning_effort\` that \`dispatch-model --host=codex\` printed (a field printed as \`omit\` left off):`,
      `${i1}${b1 ?? ''}task_name: "${underscored(name)}"`,
      `${i1}${b1 ?? ''}fork_turns: "none"`,
      `${i2}${b2 ?? ''}message: |`,
      `${body}${opening(name)}`,
      `${body}`,
    ].join('\n')],
  // Explore, a built-in agent type with no definition
  ['the analyzer\'s Explore launch', /Use the Task tool with `subagent_type="Explore"`/g, `Use ${EXPLORE}`],
  ['the product design\'s Explore fan-out', /through the Task tool with `subagent_type="Explore"`/g, `through ${EXPLORE}`],
  // the prose that names the Task tool or the type field
  ['init\'s note on agents', /Use the \*\*Task tool with `docs-operator` subagent\*\* \(subagent_type: `maister:docs-operator`\) for all docs-manager operations, and \*\*Task tool\*\* for project-analyzer\./g,
    'Use `spawn_agent` for the `docs-operator` subagent (agent `maister:docs-operator`) for all docs-manager operations, and for project-analyzer.'],
  ['init\'s note on returning', /The Task tool returns control to this skill after completion/g, 'A `spawn_agent` call returns control to this skill after completion'],
  ['the audit skill\'s action line', /Call the Task tool with subagent_type="maister:spec-auditor" NOW\./g, 'Call `spawn_agent` for the agent `maister:spec-auditor` NOW.'],
  ['the scanners\' launch', /Use the Task tool with `subagent_type: maister:standards-scanner` for each phase\./g, 'Use `spawn_agent` for the agent `maister:standards-scanner`, once per phase.'],
  ['the implementer\'s input line', /\*\*Input\*\* \(via Task tool prompt\):/g, '**Input** (the `message` of the `spawn_agent` call, after the line that names this definition):'],
  ['the framework\'s delegation line', /Task tool for agents/g, '`spawn_agent` for agents'],
  ['the agent step convention', /\| `agent:` step \| Task tool, passing the `model` and (`reasoning_effort`|`effort`) the `runs:` line prints beside the agent type;/g,
    (all, effort) => `| \`agent:\` step | \`spawn_agent\` with no agent type, passing the \`model\` and ${effort} the \`runs:\` line prints;`],
  ['the agent scheme', /An agent, through the host's Task tool/g, 'An agent, through `spawn_agent`'],
  ['the verbs note on the call', /beside `subagent_type`/g, 'beside `task_name`'],
  ['a runner bullet', /`subagent_type: maister:([a-z0-9-]+)`(?:, `description: [^`]*`)?([;,])/g,
    (all, name, end) => `\`spawn_agent\` with no agent type, \`task_name: ${underscored(name)}\`, \`fork_turns: none\` and a \`message\` that opens \`${opening(name)}\` before the prompt${end}`],
  ['an agent named by its type field', /subagent_type:? `(maister:[a-z0-9-]+)`/g, (all, name) => `agent \`${name}\``],
  ['a dispatch through the Task tool', /\b(via|through|with)\s+(?:the\s+)?Task tool\b/g, 'through `spawn_agent`'],
  ['a dispatch using the Task tool', /\busing the Task tool\b/g, 'using `spawn_agent`'],
  // the background field, which spawn_agent does not take
  ['a runner\'s foreground bullet', /\*\*`run_in_background: false`, set explicitly on every host\.\*\*\s+Where the agent tool takes a\s+`mode` instead, the foreground one, never `background`\.\s+Left unset, the host may start the\s+runner in the background: the call returns at once, and the turn ends before the\s+(?:waves|loop)\s+do(?:es)?\.(\s+)/g,
    (all, gap) => `**No background field**: \`spawn_agent\` takes none, and a field it does not take fails the call.${gap}`],
  ['a checklist\'s foreground line', /The runner dispatched with `run_in_background: false` and the `dispatch-model` values/g, 'The runner dispatched with no background field and the `dispatch-model` values'],
  ['an implementer call\'s background field', /, `run_in_background: false`, and its/g, ', and its'],
  ['the verification runner\'s background field', /carries `run_in_background: false`\. A host that runs it in the\s+background anyway/g,
    'goes with no background field, which `spawn_agent` does not take. A host that runs it in the background anyway'],
  // the web tools
  ['the methodologies\' web search', /^- WebSearch: Find authoritative sources$/gm, `- A web tool if the session offers one (${SANDBOX}): find authoritative sources`],
  ['the methodologies\' web fetch', /^- WebFetch: Read external documentation$/gm, '- The same web tool: read external documentation'],
  ['a web tool column', /WebSearch, WebFetch \|/g, `${WEB} (${SANDBOX}) |`],
  ['the gatherer\'s web tools', /external-focused → WebSearch\/WebFetch/g, `external-focused → ${WEB}`],
  ['the classifier\'s web fetch step', /\*\*WebFetch\*\*: For URLs,/g, `**A web tool** (if the session offers one; ${SANDBOX}): For URLs,`],
  ['the classifier\'s fallback chain', /MCP → CLI → WebFetch → prompt user/g, `MCP → CLI → ${WEB} → prompt user`],
  ['the classifier\'s generic source', /\*\*Generic\*\*: WebFetch for URLs;/g, `**Generic**: ${WEB}, for URLs;`],
  ['a fetch by a web tool', /, or WebFetch\b/g, `, or ${WEB}`],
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
    if (pattern.test(text)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} still names ${what}, which Codex has none of\n`); bad = true; }
  }
}
process.exit(bad ? 1 : 0);
JS

# 5d. Plan without a plan-mode tool, asking for approval with Codex's question
#     tool (the passages and the refusal are platforms/lib.sh's).
rewrite_plan_mode "$OUT" request_user_input "" Codex

# 6. The host marker. The engine learns which host a copy ships for from one
#    line of lib/host.mjs, `export const SHIPPED_HOST = 'claude';`, switched
#    here; a marker the switch cannot find stops the build.
if [ -f "$OUT/lib/host.mjs" ]; then
  sedi -e "s/^export const SHIPPED_HOST = 'claude';\$/export const SHIPPED_HOST = 'codex';/" "$OUT/lib/host.mjs"
fi
if ! grep -q "^export const SHIPPED_HOST = 'codex';\$" "$OUT/lib/host.mjs" 2>/dev/null; then
  echo "build: $OUT/lib/host.mjs names no SHIPPED_HOST line; the engine would take this build for Claude Code's" >&2
  exit 1
fi

# 6b. The hook scripts. Each names its shape on one line,
#     `const HOOK_SHAPE = 'claude';`, switched here to `codex`: Codex reads
#     Claude Code's output shape, so the switch changes only what a script
#     reads (a subagent is a payload with `agent_id`; the question tool's call
#     carries labels and its result is a JSON string). The reminder's text is
#     Codex's: `$maister:`, a skill read from its SKILL.md, request_user_input
#     at the gates, Codex's approval and sandbox settings, and spawn_agent. A
#     script without the line, or a reminder text that is missing, stops the
#     build.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const dir = path.join(out, 'hooks');
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
const LINE = /^const HOOK_SHAPE = 'claude';$/m;
const scripts = fs.readdirSync(dir).filter(name => name.endsWith('.mjs'));
if (scripts.length === 0) fail(`${dir} holds no hook script`);
for (const name of scripts) {
  const file = path.join(dir, name);
  const text = fs.readFileSync(file, 'utf8');
  if (!LINE.test(text)) fail(`${file} names no HOOK_SHAPE line; Codex would read its payload as Claude Code's`);
  fs.writeFileSync(file, text.replace(LINE, "const HOOK_SHAPE = 'codex';"));
}
const REMINDER = [
  ["When any /maister:* command appears in the user's prompt, you MUST invoke it via the Skill tool as your FIRST action.",
    "When any $maister:* skill appears in the user's prompt, you MUST read its `SKILL.md` (`<plugin root>/skills/<name>/SKILL.md`) and follow it as your FIRST action."],
  ['you MUST invoke AskUserQuestion at every', 'you MUST invoke request_user_input at every'],
  ['regardless of permission mode (auto / acceptEdits / bypassPermissions)', 'regardless of approval policy or sandbox mode (never / on-request / danger-full-access)'],
  ['dispatch it through the Task tool, on the model and effort the engine prints for it.', 'dispatch it with one `spawn_agent` call, on the model and reasoning effort the engine prints for it.'],
];
const file = path.join(dir, 'skill-invocation-reminder.mjs');
let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fail(`${file} is missing; a Codex session would start without the reminder`);
for (const [from, to] of REMINDER) {
  if (text.split(from).length !== 2) fail(`the reminder does not hold "${from}" once; the source changed under the rewrite`);
  text = text.replace(from, () => to);
}
for (const [what, pattern] of [['/maister:', /\/maister:/], ['AskUserQuestion', /AskUserQuestion/], ['the Skill tool', /Skill tool/], ['the Task tool', /Task tool/]]) {
  if (pattern.test(text)) fail(`the reminder still names ${what}, which Codex has none of`);
}
fs.writeFileSync(file, text);
JS

# 7. Ask the engine for Codex's models: `dispatch-model --host=codex` answers
#    with the models and efforts spawn_agent takes, and spawn_agent names the
#    effort field `reasoning_effort`, so where prose names the two fields
#    together the second takes that name. Either text missing stops the build.
for pattern in '--host=claude' '`model` and `effort`'; do
  if ! grep -rqF --include='*.md' -- "$pattern" "$OUT"; then
    echo "build: no file holds $pattern; the rewrite to Codex's has nothing to rewrite" >&2
    exit 1
  fi
done
sedi_md "$OUT" -- -e 's/--host=claude/--host=codex/g' -e 's/`model` and `effort`/`model` and `reasoning_effort`/g'

# 8. The plugin root. A Codex session's shell holds no plugin-root variable, so
#    a skill command naming ${CLAUDE_PLUGIN_ROOT} would name an empty one; it
#    names `<plugin root>` instead, the directory two levels above the skill's
#    listed SKILL.md, which the model knows. Hooks get PLUGIN_ROOT from Codex
#    and no .mjs is rewritten: the runtime code finds the plugin from its own
#    location.
if ! grep -rqF --include='*.md' '${CLAUDE_PLUGIN_ROOT}' "$OUT/skills"; then
  echo "build: no skill names \${CLAUDE_PLUGIN_ROOT}; the plugin-root rewrite has nothing to rewrite" >&2
  exit 1
fi
sedi_md "$OUT/skills" "$OUT/agents" -- 's/\${CLAUDE_PLUGIN_ROOT}/<plugin root>/g'
if grep -rln --include='*.md' 'CLAUDE_PLUGIN_ROOT' "$OUT/skills" "$OUT/agents" >&2; then
  echo "build: the plugin-root variable survives in another spelling in the files above" >&2
  exit 1
fi

# 9. The question picker, rendered for a tool without option previews: Codex's
#    question tool takes up to three questions of up to three options each,
#    with a description per option and no preview (render_plain_picker).
render_plain_picker "$OUT/skills"

# 9b. The passages marked for one host, in every skill file and agent:
#     Claude Code's are dropped, Codex's uncommented and Copilot's dropped
#     (render_host_passages).
render_host_passages codex "$OUT/skills" "$OUT/agents"

# 9c. Questions. Codex's question tool is `request_user_input`: at most three
#     questions to a call, each with two or three options of its own and a
#     header of 12 characters or fewer, Codex's own None of the above beside
#     them, and no form, free-text field or multi-select. From 0.180.0 it is a
#     deferred tool, `message_user__request_user_input`, beside a listed
#     `request_user_input_async` that drops the descriptions and does not wait
#     for an answer; the rule says to look for the first and, with neither
#     there, to ask as plain text. Every AskUserQuestion
#     becomes it. A skill or an agent that asks questions of its own — it
#     names the tool outside the gate rule, asks a multi-select or lays a
#     question out as another tool's form — gets the tool's shape after its
#     frontmatter, with how a question written for another tool is asked
#     here: a form's properties as the call's questions, further pages of
#     three, options past three named in the question, a free-text answer as
#     typed text after the call, and a multi-select as one yes-or-no question
#     per item, three to a call. Either finding nothing to change stops the
#     build, and so does an AskUserQuestion left.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = [...markdown(path.join(out, 'skills')), ...markdown(path.join(out, 'agents'))];
const RULE = '**Questions on this host.** Codex\'s question tool, `request_user_input`, takes `{questions: [{id, header, question, options: [{label, description}]}]}`: '
  + 'at most three questions to a call, each with two or three options of its own, the recommended one first with its label ending `(Recommended)`, and a header of 12 characters or fewer. '
  + 'Where the session does not list it, search the deferred tools for `message_user__request_user_input` and ask with that; with neither there, never use `request_user_input_async`, which does not wait: write the question in your message, each option on a line of its own with its label and description, and end the turn; the person\'s next message is the answer, never a default. '
  + 'Codex adds None of the above, with a note for the person\'s own words, itself, so no option is Other; the tool has no form, no free-text field and no multi-select. '
  + 'Where this file asks otherwise, ask this way: a form\'s properties are the call\'s questions, more than three questions go in further calls of three, options past three are named in the question for the person to give in the note, '
  + 'a free-text answer is asked as typed text after the call, and a multi-select is one yes-or-no question per item, "Yes" first, three to a call, the items answered yes being the selection. '
  + 'A call the engine prints is passed whole, as printed. A refused call, an empty result or None of the above with no note is no answer: ask again, then as plain text in your message, and end the turn; the person types the answer in the next turn.';
// The gate rule names the tool in every orchestrator's hand-off; it asks nothing of its own.
const GATE_RULE = /^\*\*`→ MANDATORY GATE`.*$/gm;
let renamed = 0;
let ruled = 0;
let bad = false;
for (const file of files) {
  let text = fs.readFileSync(file, 'utf8');
  text = text.replace(/AskUserQuestion/g, () => { renamed += 1; return 'request_user_input'; });
  const own = text.replace(GATE_RULE, '');
  const front = /^---\n[\s\S]*?\n---\n/.exec(text);
  if (front && /request_user_input|multi-select|requestedSchema|`oneOf`/i.test(own)) {
    text = `${front[0]}\n${RULE}\n${text.slice(front[0].length)}`;
    ruled += 1;
  }
  fs.writeFileSync(file, text);
}
if (renamed === 0) { process.stderr.write('build: no file names AskUserQuestion; the rewrite to request_user_input found no text to rewrite\n'); bad = true; }
if (ruled === 0) { process.stderr.write('build: no skill or agent asks a question of its own; the rule of request_user_input\'s shape found no file to go in\n'); bad = true; }
process.exit(bad ? 1 : 0);
JS
if grep -rln --include='*.md' 'AskUserQuestion' "$OUT" >&2; then
  echo "build: AskUserQuestion survives in the files above; Codex asks with request_user_input" >&2
  exit 1
fi

# The variant's own install surface, copied last: it is written for Codex
# already, and no substitution applies to it.
cp "$ROOT/platforms/codex/README.md" "$OUT/README.md"

assert_libs
regenerate_interface

echo "Built Codex variant at $OUT"
