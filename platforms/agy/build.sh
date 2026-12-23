#!/bin/bash
# Builds the Antigravity CLI copy of the plugin from plugins/maister.
#   usage: build.sh [--out DIR] [--baseline FILE] [--require-baseline]
#   --out DIR           where the build goes (default dist/agy); replaced whole
#   --baseline FILE     the interface file this build replaces, to version against
#   --require-baseline  refuse to build when there is no baseline at all
# Every path a message prints is spelled with forward slashes: bash prints the
# paths it was given or found, and node splits each one on path.sep.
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

OUT_ARG="$ROOT/dist/agy"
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

# 1. The output folder. An agy build is the folder holding plugin.json at its
#    root; the guards replace no other non-empty folder.
resolve_output
guard_output plugin.json
take_baseline

rm -rf "$OUT"
cp -r "$CORE" "$OUT"
strip_crlf "$OUT"

# 2. What the Antigravity CLI cannot run is dropped, and the manifest written:
#    - display.mjs is a Claude Code hooks module (the CLI loads no modules), so
#      it goes with its state contract, the API declarations and the
#      tsconfig.json Claude Code lays beside a plugin it loads from a folder;
#    - post-compact-reminder.mjs: the CLI starts no session after a compaction;
#    - edition-check.mjs: it reads Claude Code's settings;
#    - hooks/hooks.json: the CLI reads only a root hooks.json of named hooks.
#    The manifest is plugin.json at the tree's root, holding only the keys the
#    CLI reads (its loader drops any other, and its strict validator fails on
#    the warning): the name, which must stay `maister`, the prefix a person
#    types; the version; the description naming the CLI; the author, the
#    homepage and the repository. .claude-plugin/ goes once it is written, and
#    the variant's hooks file takes the place of the source's.
rm -rf "$OUT/types" "$OUT/.claude-plugin/types" "$OUT/tsconfig.json" \
  "$OUT/hooks/display.mjs" "$OUT/hooks/post-compact-reminder.mjs" "$OUT/hooks/edition-check.mjs" \
  "$OUT/hooks/hooks.json"
node - "$CORE/.claude-plugin/plugin.json" "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const [source, out] = process.argv.slice(2);
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
let manifest;
try { manifest = JSON.parse(fs.readFileSync(source, 'utf8')); } catch (error) { fail(`${source.split(path.sep).join('/')} is not a JSON manifest: ${error.message}`); }
if (manifest.name !== 'maister') fail(`the source manifest is named '${manifest.name}', not 'maister'; the CLI would list its skills under another prefix`);
if (typeof manifest.description !== 'string' || !manifest.description.includes('for Claude Code')) {
  fail(`the source manifest's description does not say 'for Claude Code'; the build cannot name the Antigravity CLI in its place`);
}
const agy = {
  name: manifest.name,
  version: manifest.version,
  description: manifest.description.replace('for Claude Code', 'for the Antigravity CLI'),
  ...Object.fromEntries(['author', 'homepage', 'repository'].filter(key => key in manifest).map(key => [key, manifest[key]])),
};
fs.writeFileSync(path.join(out, 'plugin.json'), `${JSON.stringify(agy, null, 2)}\n`);
JS
rm -rf "$OUT/.claude-plugin"
cp "$ROOT/platforms/agy/hooks.json" "$OUT/hooks.json"

# 3. Names and commands. The CLI lists a plugin's skills as `<plugin>:<name>`
#    itself, so the prefix goes from every skill and command name, and an
#    agent is typed by its bare name. A plugin's commands are skills here: each
#    moves to skills/<name>/SKILL.md (its frontmatter is already a skill's),
#    with wording that only fits a command reading as a skill's. A command
#    named like a skill stops the build. `/maister:<name>` stays as written: it
#    is the form a person types.
find "$OUT/skills" "$OUT/commands" -name "*.md" | while read f; do
  sedi 's/^name: maister:/name: /' "$f"
done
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

# 4. The prose rewrites, each from text the source holds; a rewrite whose text
#    is missing stops the build, so a reworded source is never shipped half
#    rewritten. A rule may span a line break, so they run on whole files.
#    - A Skill-tool invocation reads the skill: the CLI has no Skill tool, and
#      one skill loads another by reading its SKILL.md, two levels under the
#      plugin root the model knows from the skill's own path.
#    - CLAUDE.md is AGENTS.md, and the docs index is named by the CLI's include
#      form, @[Project docs](.maister/docs/INDEX.md): the CLI leaves a bare @
#      import as text. docs-manager's validation accepts the include and the
#      plain read line a Codex project writes, and warns on a bare import.
#    - The 2.x line: no 2.x build exists for the CLI to stay on.
#    - The internal skills (`user-invocable: false`, which the CLI does not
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
const INCLUDE = '@[Project docs](.maister/docs/INDEX.md)';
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
  ['the index import', /Read @\.maister\/docs\/INDEX\.md to see what's documented\./g, `Read ${INCLUDE} to see what's documented.`],
  ['the index line\'s valid form', /Verify it uses valid file reference format: @\.maister\/docs\/INDEX\.md \(with @ prefix, without backticks\)/g,
    `Verify it names the index in the include ${INCLUDE}, or in the plain read line a Codex project writes: Read \`.maister/docs/INDEX.md\` before you work`],
  ['the index line\'s wrong forms', /Warn if using incorrect formats like `\.maister\/docs\/INDEX\.md` or `@\.maister\/docs\/INDEX\.md` \(backticks\)/g,
    'Warn if it uses a bare @.maister/docs/INDEX.md import, which the Antigravity CLI leaves as plain text'],
  // the 2.x line
  ['the 2.x install line', /a terminal-driver run tells the user an install which\s+cannot run Node\.js 20 stays on the 2\.x line \(`\/plugin marketplace add SkillPanel\/maister#release\/2\.x`,\s+then `\/plugin install maister@maister-plugins-2x`\)/g,
    'a terminal-driver run tells the user to install Node.js 20 or newer, since no 2.x build of maister exists for the Antigravity CLI to stay on'],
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
    if (pattern.test(text)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} still names ${what}, which the Antigravity CLI has none of\n`); bad = true; }
  }
}
process.exit(bad ? 1 : 0);
JS

# 5. An agent's skill preload. The CLI preloads no skill for a plugin agent,
#    so each entry of a frontmatter `skills:` list becomes a line after the
#    frontmatter telling the agent to read that skill first. One naming no
#    skill of the build stops it.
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

# 6. The agents' frontmatter. A plugin agent gets the tools its `tools:` line
#    names, and with no line a read-only set. The line names only tools the CLI
#    was seen to grant a plugin agent: an unknown name can stop the agent from
#    starting, some are dropped without a word, and browser tools are refused.
#    `manage_task` and `schedule` go to the test suite runner, which waits on
#    a background task by ending its turn: a timer armed again on each wake
#    and the task's status are how it tells a hung suite, and `manage_task`
#    is how it stops one. `invoke_subagent` goes to the agents that dispatch, a fixed pair; a source
#    agent naming `subagent_type:` outside the pair stops the build, and so
#    does one that declares `tools:` itself, which the line would override.
#    The CLI skips an agent whose model is a Claude alias or a list, so every
#    `model:` line goes. `send_message` is granted to every plugin agent
#    whatever its line names, and an agent's reply is not passed back on this
#    host, so each agent is told to send its result with it.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const dir = path.join(out, 'agents');
const GRANTED = ['read_file', 'write_file', 'edit_file', 'run_command', 'search_web'];
const DISPATCHING = ['implementation-runner', 'verification-runner'];
const WAITING = { 'test-suite-runner': ['manage_task', 'schedule'] };
const SEND = 'On this host your reply is not passed back: send your final message\'s text to the agent that started you with `send_message`, then end.';
let bad = false;
const say = message => { process.stderr.write(`build: ${message}\n`); bad = true; };
for (const name of fs.readdirSync(dir).filter(each => each.endsWith('.md')).sort()) {
  const file = path.join(dir, name);
  const agent = name.slice(0, -3);
  const text = fs.readFileSync(file, 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!front) { say(`${path.relative(out, file).split(path.sep).join('/')} has no frontmatter to give a tools line`); continue; }
  const lines = front[1].split('\n');
  if (lines.some(line => /^tools:/.test(line))) { say(`${path.relative(out, file).split(path.sep).join('/')} already declares tools:; the agy tools line would override it`); continue; }
  const body = text.slice(front[0].length);
  if (/subagent_type:/.test(body) && !DISPATCHING.includes(agent)) {
    say(`${path.relative(out, file).split(path.sep).join('/')} names subagent_type: but is not one of the agents granted invoke_subagent (${DISPATCHING.join(', ')})`);
    continue;
  }
  const at = lines.findIndex(line => /^name:/.test(line));
  if (at < 0) { say(`${path.relative(out, file).split(path.sep).join('/')} has no name line to put the tools line after`); continue; }
  const tools = [...GRANTED, ...(DISPATCHING.includes(agent) ? ['invoke_subagent'] : []), ...(WAITING[agent] ?? [])];
  const kept = lines.filter(line => !/^model:/.test(line));
  kept.splice(kept.findIndex(line => /^name:/.test(line)) + 1, 0, `tools: [${tools.join(', ')}]`);
  fs.writeFileSync(file, `---\n${kept.join('\n')}\n---\n\n${SEND}\n${body}`);
}
for (const agent of DISPATCHING) {
  if (!fs.existsSync(path.join(dir, `${agent}.md`))) say(`agents/${agent}.md is missing; the agents granted invoke_subagent name it`);
}
for (const agent of Object.keys(WAITING)) {
  if (!fs.existsSync(path.join(dir, `${agent}.md`))) say(`agents/${agent}.md is missing; the agents granted manage_task and schedule name it`);
}
process.exit(bad ? 1 : 0);
JS

# 7. Agent dispatch and the web tools.
#    - The CLI's agent tool is `invoke_subagent`: an agent is one call with
#      the agent's bare name as its `TypeName`, a `Role`, the `Model` the
#      engine prints (no effort: the call takes none) and a `Prompt` whose
#      first line names the plugin root. `Explore` is the CLI's built-in
#      `research` type. The call returns at once and the agent's result comes
#      back as its message, so the session ends its turn and waits for it.
#      The call takes no background field, so every sentence that sets one
#      loses it.
#    - WebSearch is search_web. WebFetch is read_url_content in the main
#      session, and search_web in an agent, which is granted no
#      read_url_content: search_web also finds a page by its URL.
#    A rule whose text is missing stops the build. Every skill or agent file
#    naming invoke_subagent then gets the dispatch rule after its frontmatter.
#    The leftover check runs after the host passages are resolved (step 13),
#    since a Codex passage names spawn_agent until then.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const files = [...markdown(path.join(out, 'skills')), ...markdown(path.join(out, 'agents'))];
const relative = file => path.relative(out, file).split(path.sep).join('/');
const RESEARCH = '`invoke_subagent` with `TypeName: research` (the CLI\'s built-in read-and-search type, which stands for `Explore`), a `Role`, the printed `Model`, and the prompt, opening with the plugin-root line';
const WAIT = 'invoke_subagent returns at once: end your turn and wait for each agent\'s message before you read what it writes or send the step\'s closing write.';
const RULES = [
  // a call block: Task tool header, subagent_type line, prompt: |
  ['a Task-tool call block', /^([ \t]*)(?:Use )?Task [Tt]ool:\n([ \t]*)(- )?subagent_type: "maister:([a-z0-9-]+)"\n(?:(?:[ \t]+|- )[^\n]*\n)*?([ \t]*)(- )?prompt: \|\n([ \t]+)/gm,
    (all, head, i1, b1, name, i2, b2, body) => [
      `${head}Call \`invoke_subagent\` with the \`Model\` \`dispatch-model --host=agy\` printed (left off when printed \`omit\`):`,
      `${i1}${b1 ?? ''}TypeName: "${name}"`,
      `${i1}${b1 ?? ''}Role: "${name}"`,
      `${i2}${b2 ?? ''}Prompt: |`,
      `${body}Maister plugin root: <plugin root>`,
      `${body}`,
    ].join('\n')],
  // Explore, the CLI's built-in research type
  ['the analyzer\'s Explore launch', /Use the Task tool with `subagent_type="Explore"`/g, `Use ${RESEARCH}`],
  ['the product design\'s Explore fan-out', /through the Task tool with `subagent_type="Explore"`/g, `through ${RESEARCH}`],
  // the prose that names the Task tool or the type field
  ['init\'s note on agents', /Use the \*\*Task tool with `docs-operator` subagent\*\* \(subagent_type: `maister:docs-operator`\) for all docs-manager operations, and \*\*Task tool\*\* for project-analyzer\./g,
    'Use `invoke_subagent` with `TypeName: docs-operator` for all docs-manager operations, and with `TypeName: project-analyzer` for project analysis.'],
  ['init\'s note on returning', /The Task tool returns control to this skill after completion/g, 'An agent started with `invoke_subagent` returns control to this skill after completion'],
  ['the audit skill\'s action line', /Call the Task tool with subagent_type="maister:spec-auditor" NOW\./g, 'Call `invoke_subagent` with `TypeName: spec-auditor` NOW.'],
  ['the scanners\' launch', /Use the Task tool with `subagent_type: maister:standards-scanner` for each phase\./g, 'Use `invoke_subagent` with `TypeName: standards-scanner`, once per phase.'],
  ['the implementer\'s input line', /\*\*Input\*\* \(via Task tool prompt\):/g, '**Input** (the `Prompt` of the `invoke_subagent` call, after its plugin-root line):'],
  ['the framework\'s delegation line', /Task tool for agents/g, '`invoke_subagent` for agents'],
  ['the agent step convention', /\| `agent:` step \| Task tool, passing the `model` and `effort` the `runs:` line prints beside the agent type; a field/g,
    `| \`agent:\` step | \`invoke_subagent\` with \`TypeName\` the agent's name without its prefix, passing the \`Model\` the \`runs:\` line prints (no effort); ${WAIT} A field`],
  ['the agent scheme', /An agent, through the host's Task tool/g, 'An agent, through `invoke_subagent`'],
  ['the verbs note on the call', /beside `subagent_type`/g, 'beside `TypeName`'],
  ['the verbs note on Codex\'s call form', /on Codex always, first, the call form of an agent \(one `spawn_agent` call [^)]*\) and, per agent, the path of its definition, a built-in agent type's having none, or a missing file's, which prints one `warning: dispatch-model-agent-undefined:` line on stderr; on the Antigravity CLI (always, first, the call form of an agent \(one `invoke_subagent` call: [^)]*\))/g,
    (all, note) => note],
  ['a runner bullet', /`subagent_type: maister:([a-z0-9-]+)`(?:, `description: [^`]*`)?([;,])/g,
    (all, name, end) => `\`invoke_subagent\` with \`TypeName: ${name}\`, a \`Role\`, and a \`Prompt\` that opens with the plugin-root line${end}`],
  ['an agent named by its type field', /subagent_type:? `maister:([a-z0-9-]+)`/g, (all, name) => `agent \`${name}\``],
  ['a dispatch through the Task tool', /\b(via|through|with)\s+(?:the\s+)?Task tool\b/g, 'through `invoke_subagent`'],
  ['a dispatch using the Task tool', /\busing the Task tool\b/g, 'using `invoke_subagent`'],
  // the background field, which invoke_subagent does not take, and the wait
  // that follows each call: each site is rewritten on its own, so a hand-off
  // ends its turn to wait for the runner while a runner's fan-out stays one
  // message, its wait coming once every call is out
  ['a runner\'s foreground bullet', /\*\*`run_in_background: false`, set explicitly on every host\.\*\*\s+Where the agent tool takes a\s+`mode` instead, the foreground one, never `background`\.\s+Left unset, the host may start the\s+runner in the background: the call returns at once, and the turn ends before the\s+(?:waves|loop)\s+do(?:es)?\.\s+If a host starts it in the background anyway, wait for its completion notice — never\s+run\s+`runner-step` while it still runs, and never end the turn there;/g,
    '**No background field**: `invoke_subagent` takes none and always returns at once: end the turn and wait for the runner\'s message;'],
  ['a checklist\'s foreground line', /The runner dispatched with `run_in_background: false` and the `dispatch-model` values/g, 'The runner dispatched with no background field and the `dispatch-model` values'],
  ['an implementer call\'s background field', /, `run_in_background: false`, and its/g, ', and its'],
  ['the verification runner\'s background field', /carries `run_in_background: false`\. A host that runs it in the\s+background anyway/g,
    'goes with no background field, which `invoke_subagent` does not take; every call returns at once. A host that runs it in the background anyway'],
  ['a wait bullet', /and never end the turn here/g, 'end the turn and wait for the next message, never running `runner-step` while one is out'],
  // the web tools
  ['a web tool pair', /WebSearch(?:, |\/)WebFetch/g, 'search_web'],
  ['the methodologies\' web search', /^- WebSearch: Find authoritative sources$/gm, '- search_web: Find authoritative sources'],
  ['the main session\'s web fetch', /, or WebFetch\)/g, ', or read_url_content)', file => relative(file) === 'skills/work/SKILL.md'],
  ['an agent\'s web fetch', /\bWebFetch\b/g, 'search_web', file => relative(file).startsWith('agents/') || relative(file) === 'skills/research/references/research-methodologies.md'],
];
const texts = new Map(files.map(file => [file, fs.readFileSync(file, 'utf8')]));
let bad = false;
for (const [name, pattern, replacement, only = () => true] of RULES) {
  let count = 0;
  for (const [file, text] of texts) {
    if (!only(file)) continue;
    const next = text.replace(pattern, (...args) => { count += 1; return typeof replacement === 'function' ? replacement(...args) : replacement; });
    texts.set(file, next);
  }
  if (count === 0) { process.stderr.write(`build: the rewrite of ${name} found no text to rewrite; the source changed under it\n`); bad = true; }
}
// The dispatch rule, after the frontmatter of each skill or agent naming the
// call (in an agent, after its send_message line).
const SEND = 'On this host your reply is not passed back: send your final message\'s text to the agent that started you with `send_message`, then end.';
const RULE = [
  '**Dispatch on this host.** An agent is one `invoke_subagent` call:',
  '- `TypeName`: the agent\'s name without the `maister:` prefix (`Explore` is the CLI\'s built-in `research`);',
  '- `Role`: a few words naming the job;',
  '- `Model`: the model the `dispatch-model` line printed for it, left off when printed `omit` (the call takes no effort);',
  '- `Prompt`: its first line is `Maister plugin root: <the plugin root\'s absolute path>`, then the prompt.',
  '',
  'The call returns at once; the agent\'s result comes back as its message. End your turn and wait for it, for every agent you started, before any step that reads what it writes. A notice that an agent went idle is not its result: ask it for its result with `send_message` and wait again.',
  '',
  'An agent named here is always dispatched, never its work done in the session.',
].join('\n');
let ruled = 0;
for (const [file, text] of texts) {
  const front = /^---\n[\s\S]*?\n---\n/.exec(text);
  if (!front || !text.includes('invoke_subagent')) continue;
  let at = front[0].length;
  if (text.startsWith(`\n${SEND}\n`, at)) at += SEND.length + 2;
  texts.set(file, `${text.slice(0, at)}\n${RULE}\n${text.slice(at)}`);
  ruled += 1;
}
if (ruled === 0) { process.stderr.write('build: no skill or agent names invoke_subagent; the dispatch rule found no file to go in\n'); bad = true; }
for (const [file, text] of texts) fs.writeFileSync(file, text);
process.exit(bad ? 1 : 0);
JS

# 8. Plan without a plan-mode tool, asking for approval with the CLI's
#    question tool (the passages and the refusal are platforms/lib.sh's).
rewrite_plan_mode "$OUT" ask_question "" "the Antigravity CLI"

# 9. The host marker. The engine learns which host a copy ships for from one
#    line of lib/host.mjs, `export const SHIPPED_HOST = 'claude';`, switched
#    here; a marker the switch cannot find stops the build.
if [ -f "$OUT/lib/host.mjs" ]; then
  sedi -e "s/^export const SHIPPED_HOST = 'claude';\$/export const SHIPPED_HOST = 'agy';/" "$OUT/lib/host.mjs"
fi
if ! grep -q "^export const SHIPPED_HOST = 'agy';\$" "$OUT/lib/host.mjs" 2>/dev/null; then
  echo "build: $OUT/lib/host.mjs names no SHIPPED_HOST line; the engine would take this build for Claude Code's" >&2
  exit 1
fi

# 10. The hook scripts. Each names its shape on one line,
#     `const HOOK_SHAPE = 'claude';`, switched here to `agy`, which selects
#     the CLI's payload and output shapes. The reminder's text is the CLI's:
#     a /maister: skill followed as the first action, read from its SKILL.md
#     when the CLI has not expanded it, ask_question at the gates, the CLI's
#     permission settings, invoke_subagent with its wait, and the plugin root's
#     read rule letting a skill's own files be read. The gate-rule sentence
#     keeps its tail. A script without the line, or a reminder text that is
#     missing, stops the build.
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
  if (!LINE.test(text)) fail(`${path.relative(out, file).split(path.sep).join('/')} names no HOOK_SHAPE line; the Antigravity CLI would read its payload as Claude Code's`);
  fs.writeFileSync(file, text.replace(LINE, "const HOOK_SHAPE = 'agy';"));
}
const REMINDER = [
  ["When any /maister:* command appears in the user's prompt, you MUST invoke it via the Skill tool as your FIRST action.",
    "When any /maister:* skill appears in the user's prompt, you MUST follow that skill as your FIRST action; when the CLI has not expanded it, read `<plugin root>/skills/<name>/SKILL.md` and follow it."],
  ['you MUST invoke AskUserQuestion at every', 'you MUST invoke ask_question at every'],
  ['regardless of permission mode (auto / acceptEdits / bypassPermissions)', 'regardless of permission settings (request-review / --dangerously-skip-permissions)'],
  ['dispatch it through the Task tool, on the model and effort the engine prints for it.',
    "dispatch it as one `invoke_subagent` call, its `TypeName` the agent's bare name, on the `Model` the engine prints for it. invoke_subagent returns at once: end your turn and wait for each agent's message before you read what it writes or send the step's closing write."],
  ['never the read tool:', "never the read tool, except a skill's \\`SKILL.md\\` and a section file its pointer names, which you read and follow:"],
];
const file = path.join(dir, 'skill-invocation-reminder.mjs');
let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fail('hooks/skill-invocation-reminder.mjs is missing; a session would start without the reminder');
for (const [from, to] of REMINDER) {
  if (text.split(from).length !== 2) fail(`the reminder does not hold "${from}" once; the source changed under the rewrite`);
  text = text.replace(from, () => to);
}
for (const [what, pattern] of [['AskUserQuestion', /AskUserQuestion/], ['the Skill tool', /Skill tool/], ['the Task tool', /Task tool/]]) {
  if (pattern.test(text)) fail(`the reminder still names ${what}, which the Antigravity CLI has none of`);
}
fs.writeFileSync(file, text);
JS

# 11. The engine answers for this host: `dispatch-model --host=agy` prints
#     the model a project set, or `omit` for the session's, and no effort,
#     and the call names its one field
#     `Model`, so where prose names the two fields together they become that
#     one, in an order that keeps each sentence whole. Each rule's text missing
#     stops the build.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
const RULES = [
  ['the host flag', /--host=claude/g, '--host=agy'],
  ['the copy of the two values', /copy its two values/g, 'copy its model'],
  ['the Explore fan-out\'s two values', /copy the two values/g, 'copy the model'],
  ['the verification runner\'s field pair', /Their `model` and `effort` are/g, 'Their `Model` is'],
  ['a field pair\'s fields', /`model` and `effort`(\s+)fields/g, '`Model`$1field'],
  ['a field pair', /`model` and `effort`/g, '`Model`'],
];
const texts = new Map(markdown(out).map(file => [file, fs.readFileSync(file, 'utf8')]));
let bad = false;
for (const [name, pattern, replacement] of RULES) {
  let count = 0;
  for (const [file, text] of texts) {
    count += (text.match(pattern) ?? []).length;
    texts.set(file, text.replace(pattern, replacement));
  }
  if (count === 0) { process.stderr.write(`build: the rewrite of ${name} found no text to rewrite; the source changed under it\n`); bad = true; }
}
for (const [file, text] of texts) fs.writeFileSync(file, text);
process.exit(bad ? 1 : 0);
JS

# 12. The plugin root. The CLI's shell holds no plugin-root variable, so a
#     skill command naming ${CLAUDE_PLUGIN_ROOT} names `<plugin root>`
#     instead, the directory two levels above the skill's SKILL.md, which an
#     expanded skill is told. The sentences saying which directory that is name
#     this tree's one manifest. Hooks find the plugin from their own location,
#     and no .mjs is rewritten.
if ! grep -rqF --include='*.md' '${CLAUDE_PLUGIN_ROOT}' "$OUT/skills"; then
  echo "build: no skill names \${CLAUDE_PLUGIN_ROOT}; the plugin-root rewrite has nothing to rewrite" >&2
  exit 1
fi
find "$OUT/skills" "$OUT/agents" -name "*.md" | while read f; do
  sedi 's/\${CLAUDE_PLUGIN_ROOT}/<plugin root>/g' "$f"
done
if grep -rln --include='*.md' 'CLAUDE_PLUGIN_ROOT' "$OUT/skills" "$OUT/agents" >&2; then
  echo "build: the plugin-root variable survives in another spelling in the files above" >&2
  exit 1
fi
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const RULES = [
  ['skills/workflow-engine/SKILL.md', 'the engine\'s plugin-root sentence', /the directory holding `\.codex-plugin\/plugin\.json` or `\.claude-plugin\/plugin\.json`/g],
  ['skills/mockup-studio/SKILL.md', 'the studio\'s plugin-root sentence', /the one holding `\.codex-plugin\/plugin\.json` or\s+`\.claude-plugin\/plugin\.json`/g],
];
let bad = false;
for (const [relative, name, pattern] of RULES) {
  const file = path.join(out, relative);
  const text = fs.readFileSync(file, 'utf8');
  const next = text.replace(pattern, 'the directory holding `plugin.json` at its root');
  if (next === text) { process.stderr.write(`build: the rewrite of ${name} found no text to rewrite; the source changed under it\n`); bad = true; }
  fs.writeFileSync(file, next);
}
process.exit(bad ? 1 : 0);
JS

# 13. The question picker, rendered for a tool without option previews: the
#     CLI's question tool takes plain-string options (render_plain_picker).
#     Then the passages marked for one host: Claude Code's are dropped, this
#     CLI's uncommented and every other host's dropped (render_host_passages).
#     Then nothing of another host's dispatch or web tools may be left.
find "$OUT/skills" -name "*.md" | while read f; do
  render_plain_picker "$f"
done
find "$OUT/skills" "$OUT/agents" -name "*.md" | while read f; do
  render_host_passages agy "$f"
done
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const markdown = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? markdown(full) : entry.name.endsWith('.md') ? [full] : [];
});
let bad = false;
for (const file of [...markdown(path.join(out, 'skills')), ...markdown(path.join(out, 'agents'))]) {
  const text = fs.readFileSync(file, 'utf8');
  for (const [what, pattern] of [['the Task tool', /Task\s+[Tt]ool/], ['subagent_type', /subagent_type/], ['run_in_background', /run_in_background/], ['spawn_agent', /spawn_agent/], ['WebFetch or WebSearch', /WebFetch|WebSearch/]]) {
    if (pattern.test(text)) { process.stderr.write(`build: ${path.relative(out, file).split(path.sep).join('/')} still names ${what}, which the Antigravity CLI has none of\n`); bad = true; }
  }
}
process.exit(bad ? 1 : 0);
JS

# 14. Questions. The CLI's question tool is `ask_question`: a call of
#     questions, each with plain-string options and a multi-select flag, the
#     CLI's own Write-in beside them. Every AskUserQuestion becomes it. A skill
#     or an agent that asks questions of its own — it names the tool outside
#     the gate rule, asks a multi-select or lays a question out as another
#     tool's form — gets the tool's shape after its frontmatter (in an agent,
#     after its send_message line). Either finding nothing to change stops the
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
const SEND = 'On this host your reply is not passed back: send your final message\'s text to the agent that started you with `send_message`, then end.';
const RULE = '**Questions on this host.** The Antigravity CLI\'s question tool, `ask_question`, takes `{questions: [{question, options: [<label>, …], is_multi_select}]}`: '
  + 'each option is a plain label, its description written in the question text as a `- <label>: <description>` line, and a multi-select is asked natively, `is_multi_select` true. '
  + 'The recommended option comes first, its label ending ` (Recommended)`; the CLI adds Write-in, for the person\'s own words, itself, so no option is Other. '
  + 'Where this file asks otherwise, ask this way: a form\'s properties are the call\'s questions, and a free-text answer is asked as typed text after the call, and the turn ends. '
  + 'A call the engine prints is passed whole, as printed. An answer of `User Skipped`, or none, is no answer: ask again through the engine. In print mode nobody can answer: stop and say so.';
// The gate rule names the tool in every orchestrator's hand-off; it asks nothing of its own.
const GATE_RULE = /^\*\*`→ MANDATORY GATE`.*$/gm;
let renamed = 0;
let ruled = 0;
let bad = false;
for (const file of files) {
  let text = fs.readFileSync(file, 'utf8');
  text = text.replace(/AskUserQuestion/g, () => { renamed += 1; return 'ask_question'; });
  const own = text.replace(GATE_RULE, '');
  const front = /^---\n[\s\S]*?\n---\n/.exec(text);
  if (front && /ask_question|multi-select|requestedSchema|`oneOf`/i.test(own)) {
    let at = front[0].length;
    if (text.startsWith(`\n${SEND}\n`, at)) at += SEND.length + 2;
    text = `${text.slice(0, at)}\n${RULE}\n${text.slice(at)}`;
    ruled += 1;
  }
  fs.writeFileSync(file, text);
}
if (renamed === 0) { process.stderr.write('build: no file names AskUserQuestion; the rewrite to ask_question found no text to rewrite\n'); bad = true; }
if (ruled === 0) { process.stderr.write('build: no skill or agent asks a question of its own; the rule of ask_question\'s shape found no file to go in\n'); bad = true; }
process.exit(bad ? 1 : 0);
JS
if grep -rln --include='*.md' 'AskUserQuestion' "$OUT" >&2; then
  echo "build: AskUserQuestion survives in the files above; the Antigravity CLI asks with ask_question" >&2
  exit 1
fi

# 15. The skill split, last of the rewrites, on the text that ships. This host
#     loads at most 24,000 bytes of a skill, so a body at or over that moves its
#     `##` sections, largest first (a tie to the later one), into
#     references/<slug>.md until it is 20,000 bytes or less. In SKILL.md a moved
#     section keeps its heading and gains one line telling the reader to read the
#     file now; the file opens with a line saying what it is part of. Only a
#     markdown link that opens with references/, assets/, scripts/ or ../ is
#     rewritten, so it still resolves from references/. The build prints one
#     line for each skill it split, and stops when a name is taken or a body
#     stays over the limit.
node - "$OUT" <<'JS'
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const fail = message => { process.stderr.write(`build: ${message}\n`); process.exit(1); };
const LIMIT = 24000;
const TARGET = 20000;
const bytes = text => Buffer.byteLength(text, 'utf8');
const FRONT = /^---\n[\s\S]*?\n---\n/;
const isFence = line => /^\s*(```|~~~)/.test(line);
// A moved section's relative links keep resolving from references/.
const RELATIVE = /^(?:references|assets|scripts)\/|^\.\.\//;
const relink = text => {
  let fenced = false;
  return text.split('\n').map(line => {
    if (isFence(line)) { fenced = !fenced; return line; }
    if (fenced) return line;
    return line.split(/(`+[^`]*`+)/).map((part, at) => at % 2 === 1 ? part : part.replace(/(\]\()([^)\s]+)(\))/g, (all, open, target, close) => (RELATIVE.test(target) ? `${open}../${target}${close}` : all))).join('');
  }).join('\n');
};
const slugOf = heading => heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
const skillsDir = path.join(out, 'skills');
for (const skill of fs.readdirSync(skillsDir).sort()) {
  const file = path.join(skillsDir, skill, 'SKILL.md');
  if (!fs.existsSync(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  const front = FRONT.exec(text);
  const head = front ? front[0] : '';
  let body = text.slice(head.length);
  const before = bytes(body);
  if (before < LIMIT) continue;
  // The sections: each from its ## heading line to the next, outside a fence.
  const lines = body.split('\n');
  const starts = [];
  let fenced = false;
  lines.forEach((line, at) => {
    if (isFence(line)) fenced = !fenced;
    else if (!fenced && /^## /.test(line)) starts.push(at);
  });
  const sections = starts.map((start, at) => {
    const end = at + 1 < starts.length ? starts[at + 1] : lines.length;
    const own = lines.slice(start, end).join('\n') + (end < lines.length ? '\n' : '');
    return { start, end, heading: lines[start], text: own, size: bytes(own), moved: false };
  });
  const pointers = new Map();
  const written = [];
  const slugs = new Set();
  let size = before;
  const pointerFor = slug => `This section is in its own file because this host loads at most 24,000 bytes of a skill: read \`<plugin root>/skills/${skill}/references/${slug}.md\` now and follow it as this section, then go on below.`;
  while (size > TARGET) {
    let pick = null;
    sections.forEach((section, at) => { if (!section.moved && (pick === null || section.size >= sections[pick].size)) pick = at; });
    if (pick === null) break;
    const section = sections[pick];
    const title = section.heading.replace(/^## /, '');
    const slug = slugOf(title);
    if (!slug) fail(`the section "${title}" of skill ${skill} has no letters or digits for a file name`);
    const target = path.join(skillsDir, skill, 'references', `${slug}.md`);
    if (slugs.has(slug) || fs.existsSync(target)) fail(`moving the section "${title}" of skill ${skill} would overwrite references/${slug}.md, which exists already`);
    slugs.add(slug);
    const core = section.text.replace(/\s+$/, '');
    const tail = section.text.slice(core.length);
    const replacement = `${section.heading}\n\n${pointerFor(slug)}${tail}`;
    const intro = `This file is part of \`<plugin root>/skills/${skill}/SKILL.md\`, moved whole by the build; a relative path in it such as \`references/<x>.md\` is relative to \`<plugin root>/skills/${skill}/\`.`;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${intro}\n\n${relink(core)}\n`);
    written.push(target);
    pointers.set(pick, replacement);
    section.moved = true;
    size -= section.size - bytes(replacement);
  }
  if (size >= LIMIT) fail(`skill ${skill} is ${size} bytes after its sections are moved; this host loads at most ${LIMIT}`);
  const parts = [];
  let at = 0;
  sections.forEach((section, index) => {
    if (!pointers.has(index)) return;
    parts.push(lines.slice(at, section.start).join('\n') + (section.start > at ? '\n' : ''));
    parts.push(pointers.get(index));
    at = section.end;
  });
  parts.push(lines.slice(at).join('\n'));
  body = parts.join('');
  fs.writeFileSync(file, head + body);
  const after = bytes(body);
  const list = written.map(each => path.relative(out, each).split(path.sep).join('/')).join(', ');
  process.stdout.write(`split ${skill}: body ${before} bytes to ${after}; wrote ${list}\n`);
}
JS

# 16. The variant's own install surface, copied last: it is written for the
#     Antigravity CLI already, and no substitution applies to it.
cp "$ROOT/platforms/agy/README.md" "$OUT/README.md"

assert_libs
regenerate_interface

echo "Built Antigravity CLI variant at $OUT"
