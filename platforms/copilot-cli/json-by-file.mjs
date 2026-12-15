#!/usr/bin/env node
/**
 * The Copilot build's JSON route: an engine call's JSON goes in a file, never
 * in the shell command. Copilot CLI can refuse a command that carries a long
 * here-string with a slash in it, and an unattended run stops there, so this
 * build's text names the file wherever the source shows the here-string. The
 * source keeps the here-string, which costs the other hosts one call fewer, and
 * carries no marked passage for this: Claude Code reads the source as it is,
 * comments included.
 *
 * Each replacement is exact text found exactly once in its file. One that is
 * missing or doubled stops the build, so a reworded source passage is never
 * shipped with the here-string still in it. What the scripts print follows the
 * host marker instead (`FILE_ONLY` in the engine's workflow.mjs).
 *
 * Usage: node json-by-file.mjs <the copied plugin tree>, run before every other
 * rewrite of the build, so `from` is the source's own text.
 */

import fs from 'node:fs';
import path from 'node:path';

const ENGINE = 'skills/workflow-engine';
const CALL = 'node <plugin root>/skills/workflow-engine/scripts/workflow.mjs';
const STATE = '--state=<run>/orchestrator-state.yml';
const FILE = '--patch-file=<run>/.state-patch.json';

const REPLACEMENTS = [
  {
    file: `${ENGINE}/SKILL.md`,
    from: `Each call starts with the engine path as an absolute directory, its JSON a here-string in single
quotes at the end (*The invocation contract* has apostrophes, Windows and the patch file):

\`\`\`
${CALL} write-state ${STATE} <<< '<json>'
${CALL} gate-request ${STATE} <<< '<json>'
${CALL} gate-revise ${STATE} --node=<gate> --option=<revise option> <<< '<json>'
\`\`\`
`,
    to: `Each call starts with the engine path as an absolute directory. **Its JSON goes in a file, never in
the command**, which this host can refuse. Write it with the file tool to
\`<run>/.state-patch.json\`, then run the call that names it (a run's first write: *Step 4*):

\`\`\`
${CALL} write-state ${STATE} ${FILE}
${CALL} gate-request ${STATE} ${FILE}
${CALL} gate-revise ${STATE} --node=<gate> --option=<revise option> ${FILE}
\`\`\`
`,
  },
  {
    file: `${ENGINE}/SKILL.md`,
    from: `assigned first and used in it, no redirection other than the here-string, no heredoc (a host's
shell-safety check refuses one holding a JSON object). Flag values`,
    to: `assigned first and used in it, no redirection, and no JSON in the command. Flag values`,
  },
  {
    file: `${ENGINE}/SKILL.md`,
    from: `**The here-string** (*Before anything else*) is single-quoted, so nothing in it is expanded. An apostrophe inside the JSON is \`'\\''\` — close the quote, an escaped quote, open
it again: \`{"summary":"the operator'\\''s note"}\`.
Never the JSON escape \`\\u0027\`, which a tool call decodes into a bare quote that ends the string early.
The typographic \`’\` may stand for an apostrophe only in a prose text value, never in code, a
command, a path or an identifier.

**bash and zsh take the here-string; on Windows every shell takes the patch file** — PowerShell
and cmd have no here-string, and Git Bash can lose a JSON escape's backslashes. Any shell takes it
for a large document (a Windows command line holds about 32 KB). Write the JSON with the file-writing tool to \`.state-patch.json\` beside \`orchestrator-state.yml\`
— the one name and place a verb reads a document from — and name it on the call:

\`\`\`
${CALL} write-state ${STATE} ${FILE}
\`\`\`
`,
    to: `**The patch file** (*Before anything else*) is the one name and place a verb reads a document from
once the run exists, an empty \`{}\` included. It holds plain JSON: no shell quoting. The verb
deletes it once the write lands; a refused one stays, so correct it in place and run the call again.
`,
  },
  {
    file: `${ENGINE}/SKILL.md`,
    from: `Three calls: \`validate --short`,
    to: `Four calls: \`validate --short`,
  },
  {
    file: `${ENGINE}/SKILL.md`,
    from: `in one message, then the freeze's \`write-state\`. Pass`,
    to: `in one message, then \`scratch-dir\` and the freeze's \`write-state\`, below. Pass`,
  },
  {
    file: `${ENGINE}/SKILL.md`,
    from: `**The freeze patch carries, and nothing else:**
`,
    to: `**The freeze patch goes in a scratch folder of its own**, since the run has none yet:

\`\`\`
${CALL} scratch-dir --for=freeze
${CALL} write-state ${STATE} --patch-file=<printed folder>/.state-patch.json
\`\`\`

The first makes a new folder, which git ignores, and prints its path. Write the patch there with the
file tool as \`.state-patch.json\`, then run the second. Each run makes its own folder.

**The freeze patch carries, and nothing else:**
`,
  },
  {
    file: `${ENGINE}/SKILL.md`,
    from: `no \`nodes\`; one here-string, never scripted from a file;`,
    to: `no \`nodes\`; written whole with the file tool, never by a script;`,
  },
  {
    file: `${ENGINE}/references/verbs.md`,
    from: `one command starting with the engine path, the
here-string or the patch file, the exit codes`,
    to: `one command starting with the engine path, the
patch file, the exit codes`,
  },
  {
    file: `${ENGINE}/references/verbs.md`,
    from: `| \`write-state\` | \`--state\`; the patch as JSON by here-string, or \`--patch-file\` naming it in the patch file;`,
    to: `| \`write-state\` | \`--state\`; \`--patch-file\` naming the patch file that holds the patch as JSON, a run's first one in the directory \`scratch-dir --for=freeze\` prints;`,
  },
  {
    file: `${ENGINE}/references/verbs.md`,
    from: `or \`--state\` and the request as JSON by here-string or in the patch file |`,
    to: `or \`--state\` and \`--patch-file\` naming the patch file that holds the request as JSON |`,
  },
  {
    file: `${ENGINE}/references/verbs.md`,
    from: `\`{note, answered_by?, at?, via?}\` by here-string, or \`--patch-file\` naming it in the patch file |`,
    to: `\`--patch-file\` naming the patch file that holds \`{note, answered_by?, at?, via?}\` |`,
  },
  {
    file: `${ENGINE}/references/verbs.md`,
    from: `the result as JSON by here-string, or \`--patch-file\` naming it in the patch file |`,
    to: `\`--patch-file\` naming the patch file that holds the result as JSON |`,
  },
  {
    file: `${ENGINE}/references/gates.md`,
    from: `its request is sent as JSON, by here-string or in the patch file.`,
    to: `its request is sent as JSON in the patch file.`,
  },
  {
    file: `${ENGINE}/references/writing-state.md`,
    from: `Write the document to the run's own \`.state-patch.json\`, name that path, and run the verb once more;`,
    to: `Write the document to the run's own \`.state-patch.json\` — before the freeze, to the one in the directory \`scratch-dir --for=freeze\` prints — name that path, and run the verb once more;`,
  },
  {
    file: `${ENGINE}/references/writing-state.md`,
    from: `| exit \`2\`, \`usage: the patch on stdin …\`, or the shell's \`argument list too long\` | The here-string never delivered a document: it arrived empty or not JSON — most often an apostrophe that closed the single quotes early — or the command line was too long. Nothing was written. Write each apostrophe inside the JSON as \`'\\''\` and run the verb once more, or send the document through the patch file, which a too-long command line always takes; the same message twice`,
    to: `| exit \`2\`, \`usage: the patch on stdin …\`, or the host refusing the command | The call named no patch file, or carried its JSON in the command. Nothing was written. Write the JSON with the file tool where the message says, name that file with \`--patch-file\`, and run the verb once more; the same message twice`,
  },
];

const root = process.argv[2];
if (!root) {
  process.stderr.write('usage: json-by-file.mjs <plugin tree>\n');
  process.exit(2);
}
for (const { file, from, to } of REPLACEMENTS) {
  const target = path.join(root, file);
  const parts = fs.readFileSync(target, 'utf8').split(from);
  if (parts.length !== 2) {
    process.stderr.write(`build: ${target} holds ${parts.length - 1} of the one passage that begins "${from.split('\n')[0].slice(0, 90)}"; `
      + 'the Copilot build would still put JSON in a command. Bring platforms/copilot-cli/json-by-file.mjs in line with the source\n');
    process.exit(1);
  }
  fs.writeFileSync(target, parts.join(to));
}
