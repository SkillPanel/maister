/**
 * The engine and the hooks, run the way a host runs them, through one shell.
 *
 *   node tests/shell-smoke.mjs --shell=<bash|zsh|pwsh|powershell|cmd>
 *
 * The verb suite spawns `node` with an argv array, so no shell ever parses a
 * call; this script does the opposite. Every engine call is one command line in
 * the invocation contract's form — `node '<plugin root>/…/workflow.mjs' <verb>
 * --flag='<path>'` — handed to the chosen shell to parse, from a plugin copy and
 * a project whose paths both hold a space. On Windows those paths are written
 * with `\`, as `CLAUDE_PLUGIN_ROOT` is. cmd.exe takes no single quotes, so its
 * lines quote with `"`.
 *
 * The run: `locate`, `validate`, `resolve`, the freeze, `run-context` and
 * `node-brief` for a node, two node writes with a patch no shell may touch, `area-brief`'s
 * fallback at a node that declares no decision areas, `gate-brief --json` at
 * the gate, the dashboard projection, `resume-check`, the documentation
 * check (`docs-manager/scripts/docs-check.mjs`), the standard candidate
 * store (`standards-update/scripts/candidates.mjs`) with its closed list and
 * its decisions check, and standards
 * discovery's findings check and external sources check
 * (`standards-discover/scripts/`), the standards groups resolver and its
 * exact rule edits (`docs-manager/scripts/standards.mjs`), and `project-profile` with its profile
 * file. The freeze travels in
 * the patch file under every shell; the node writes travel as a here-string
 * (`<<< '<json>'`, an apostrophe written `'\''`) under bash and zsh, and in the
 * patch file under every shell on Windows. Then the hooks, each started as `hooks.json`
 * starts it, under `node` in the exec form: the edition check, the two
 * session-start reminders and the destructive-command guard.
 *
 * Last, the commands the hooks and the engine print, each taken out of their
 * output and run as printed, in three rounds. The first runs from a plugin and a
 * project whose paths hold no space, which a command names bare: there a `\` on
 * Windows would be lost to bash. The second runs from paths with a space, which
 * a command names in single quotes, and the third from a plugin whose path holds
 * an apostrophe and a project whose path holds what a shell would run. cmd.exe
 * takes no single quotes, so under it the first round alone runs, without any
 * printed command that holds one.
 *
 * Prints one `ok`/`FAIL` line per check and exits 1 when any check failed.
 * Node >= 20, no dependencies; everything is written under the OS temp
 * directory and removed at the end.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parse } from '../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_PLUGIN = path.join(ROOT, 'plugins', 'maister');
const SAMPLE = path.join(ROOT, 'tests', 'fixtures', 'definitions', 'sample');
const WINDOWS = process.platform === 'win32';

const SHELLS = {
  bash: line => [bashPath() ?? 'bash', ['-c', line], {}],
  zsh: line => ['zsh', ['-c', line], {}],
  pwsh: line => ['pwsh', ['-NoProfile', '-NonInteractive', '-Command', line], {}],
  powershell: line => ['powershell', ['-NoProfile', '-NonInteractive', '-Command', line], {}],
  // `/s` strips the one pair of quotes around the whole line and keeps the rest
  // verbatim, which is how a host hands cmd.exe a command it did not write.
  cmd: line => ['cmd.exe', ['/d', '/s', '/c', `"${line}"`], { windowsVerbatimArguments: true }],
};

const shellName = (process.argv.slice(2).find(arg => arg.startsWith('--shell=')) ?? '').slice('--shell='.length);
if (!Object.hasOwn(SHELLS, shellName)) {
  process.stderr.write(`usage: node tests/shell-smoke.mjs --shell=<${Object.keys(SHELLS).join('|')}>\n`);
  process.exit(2);
}
{
  const [command, args, options] = SHELLS[shellName]('exit 0');
  const probe = spawnSync(command, args, { ...options, stdio: 'ignore' });
  if (probe.error || probe.status !== 0) {
    process.stderr.write(`${shellName} cannot be started here: ${probe.error?.message ?? `exit ${probe.status}`}\n`);
    process.exit(1);
  }
}
const quote = value => (shellName === 'cmd' ? `"${value}"` : `'${value}'`);
/**
 * The shells that take a JSON document as a here-string; the rest take the patch file. On
 * Windows every shell does: Git Bash rebuilds its arguments from the Windows command line and
 * collapses the doubled backslash of a JSON escape on the way, so a patch holding a path breaks.
 */
const HERE_STRING = !WINDOWS && (shellName === 'bash' || shellName === 'zsh');

let failed = 0;
function check(name, ok, detail = '') {
  if (ok) process.stdout.write(`ok    ${name}\n`);
  else {
    failed += 1;
    process.stdout.write(`FAIL  ${name}${detail ? `\n      ${String(detail).trim().split('\n').join('\n      ')}` : ''}\n`);
  }
  return ok;
}

// ---------------------------------------------------------------------------
// the scratch: a plugin copy and a project, both under a path with a space
// ---------------------------------------------------------------------------

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-smoke-'));
const pluginRoot = path.join(scratch, 'plugin root', 'maister');
const project = path.join(scratch, 'project dir');
const runRelative = '.maister/tasks/development/2026-01-05-shell-smoke';
const runDir = path.join(project, ...runRelative.split('/'));
const statePath = path.join(runDir, 'orchestrator-state.yml');
const patchPath = path.join(runDir, '.state-patch.json');
const configDir = path.join(scratch, 'claude config');
const gitConfig = path.join(scratch, 'gitconfig');

fs.cpSync(SOURCE_PLUGIN, pluginRoot, { recursive: true });
const workflows = path.join(project, '.maister', 'workflows');
fs.mkdirSync(workflows, { recursive: true });
fs.copyFileSync(`${SAMPLE}.yml`, path.join(workflows, 'development.yml'));
fs.copyFileSync(`${SAMPLE}.md`, path.join(workflows, 'development.md'));
fs.mkdirSync(runDir, { recursive: true });
fs.mkdirSync(configDir);
fs.writeFileSync(gitConfig, '');

// The same isolation the verb suite gives its children: no operator config, no
// operator git identity, a fixed login name, and no dashboard opened in a browser.
const env = { ...process.env, CLAUDE_CONFIG_DIR: configDir, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1', USER: 'tester', USERNAME: 'tester', MAISTER_NO_OPEN: '1' };
delete env.CLAUDE_PROJECT_DIR;
// Nor the session ids, which would change what a run records and where its
// pointer goes.
delete env.MAISTER_SESSION_ID;
delete env.CODEX_SESSION_ID;
delete env.OPENCODE_SESSION_ID;
delete env.MAISTER_OPENCODE_PID;

const engine = path.join(pluginRoot, 'skills', 'workflow-engine', 'scripts', 'workflow.mjs');

const docsCheck = path.join(pluginRoot, 'skills', 'docs-manager', 'scripts', 'docs-check.mjs');

const candidatesLookup = path.join(pluginRoot, 'skills', 'standards-update', 'scripts', 'candidates.mjs');

const findingsCheck = path.join(pluginRoot, 'skills', 'standards-discover', 'scripts', 'check-findings.mjs');

const standardsResolver = path.join(pluginRoot, 'skills', 'docs-manager', 'scripts', 'standards.mjs');

const externalSources = path.join(pluginRoot, 'skills', 'standards-discover', 'scripts', 'external-sources.mjs');

/** One engine call (or a call of another plugin script), as one command line through the shell, from the project root. */
function call(verb, flags, hereString = null, script = engine) {
  const words = [`node ${quote(script)}`, ...(verb ? [verb] : []), ...flags];
  // The JSON in single quotes, each apostrophe in it closed, escaped and reopened.
  if (hereString !== null) words.push(`<<< '${hereString.replaceAll("'", "'\\''")}'`);
  return runLine(words.join(' '));
}

/** One command line, whole, through the shell, from `cwd`. */
function runLine(line, cwd = project) {
  const [command, args, options] = SHELLS[shellName](line);
  const result = spawnSync(command, args, { ...options, cwd, env, encoding: 'utf8' });
  if (result.error) return { code: null, stdout: '', stderr: `${command} did not start: ${result.error.message}`, line };
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, line };
}

const flag = (name, value) => `--${name}=${quote(value)}`;
const show = result => `$ ${result.line}\nexit ${result.code}\n${result.stdout}${result.stderr}`;
const json = text => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const readState = () => JSON.parse(JSON.stringify(parse(fs.readFileSync(statePath, 'utf8'))));

/** Write the patch file with `fs`, as the host's file tool would, then send it. */
function writeState(patch) {
  fs.writeFileSync(patchPath, JSON.stringify(patch));
  return call('write-state', [flag('state', statePath), flag('patch-file', patchPath)]);
}

/** A node write by the shell's own route: the here-string where it has one, else the patch file. */
function writeNode(patch) {
  return HERE_STRING ? call('write-state', [flag('state', statePath)], JSON.stringify(patch)) : writeState(patch);
}

process.stdout.write(`shell: ${shellName}\nplugin root: ${pluginRoot}\nproject: ${project}\n\n`);

try {
  // --- the freeze -----------------------------------------------------------
  const located = call('locate', ['--name=development']);
  const where = json(located.stdout);
  check('locate finds the project workflow, its path written with /', located.code === 0 && where?.definition === '.maister/workflows/development.yml', show(located));

  const definition = where?.definition ?? '.maister/workflows/development.yml';
  const validated = call('validate', [flag('definition', definition)]);
  check('validate accepts the definition', validated.code === 0, show(validated));

  const resolved = call('resolve', [flag('definition', definition)]);
  const graph = json(resolved.stdout);
  check('resolve prints the graph', resolved.code === 0 && Array.isArray(graph?.nodes), show(resolved));
  if (!graph) throw new Error('no graph to freeze');

  const kind = node => (node.type === 'gate' ? 'gate' : node.uses.startsWith('workflow:') ? 'workflow' : 'task');
  const frozen = writeState({
    task: { title: 'Shell smoke', status: 'in_progress' },
    workflow: {
      source: graph.source ?? definition,
      overlays: graph.overlays,
      profile: graph.profile,
      graph_hash: graph.graph_hash,
      grammar_version: 1,
      name: graph.name,
      nodes: Object.fromEntries(graph.nodes.map(node => [node.id, { kind: kind(node), status: 'pending' }])),
    },
    orchestrator: { task_path: runRelative },
  });
  check('write-state freezes the run', frozen.code === 0 && fs.existsSync(statePath), show(frozen));
  check('the freeze deletes the patch file', !fs.existsSync(patchPath));

  // --- a freeze from a scratch folder, before the run folder exists ----------
  const scratched = call('scratch-dir', ['--for=freeze']);
  const firstPatch = path.join(scratched.stdout.trim(), '.state-patch.json');
  const secondState = path.join(path.dirname(path.dirname(statePath)), `${path.basename(path.dirname(statePath))}-2`, 'orchestrator-state.yml');
  check('scratch-dir makes the first write\'s folder', scratched.code === 0 && fs.existsSync(path.dirname(firstPatch)), show(scratched));
  fs.writeFileSync(firstPatch, JSON.stringify({
    task: { title: 'Shell smoke, first write by file' },
    workflow: { source: graph.source ?? definition, overlays: graph.overlays, profile: graph.profile, graph_hash: graph.graph_hash, grammar_version: 1, name: graph.name },
  }));
  const first = call('write-state', [flag('state', secondState), flag('patch-file', firstPatch), '--no-open']);
  check('the freeze lands from the scratch folder and deletes its patch', first.code === 0 && fs.existsSync(secondState) && !fs.existsSync(firstPatch), show(first));

  // --- run-context ----------------------------------------------------------
  const context = call('run-context', [flag('state', statePath), '--node=analysis']);
  const taskLine = context.stdout.split('\n').find(line => line.startsWith('task_path: ')) ?? '';
  check('run-context prints the run block for a node, from a path holding a space', context.code === 0 && context.stdout.startsWith('## Run context\n') && taskLine.endsWith('shell-smoke') && taskLine.includes('project dir'), show(context));

  // --- node-brief -----------------------------------------------------------
  const nodeBriefed = call('node-brief', [flag('state', statePath), '--node=analysis']);
  check('node-brief prints the brief of a node, from a path holding a space', nodeBriefed.code === 0 && /^engine skill: print it whole now with node '.+' reference --at=SKILL\.md, /.test(nodeBriefed.stdout) && /^## Node: analysis/m.test(nodeBriefed.stdout) && /^rules: .+ § Node conventions$/m.test(nodeBriefed.stdout), show(nodeBriefed));

  // --- node writes ----------------------------------------------------------
  const route = HERE_STRING ? 'here-string' : 'patch file';
  const running = writeNode({ nodes: { analysis: { status: 'running' } } });
  check(`a node write lands (${route})`, running.code === 0 && readState().workflow?.nodes?.analysis?.status === 'running', show(running));
  check(`no patch file is left behind (${route})`, !fs.existsSync(patchPath));

  // --- area-brief -----------------------------------------------------------
  const areas = call('area-brief', [flag('state', statePath), '--node=analysis', '--area=storage']);
  check('area-brief at a node with no decision areas warns and prints nothing', areas.code === 0 && areas.stdout === '' && areas.stderr.trim() === 'warning: decision-areas-missing:not-declared', show(areas));

  const note = "Two gaps: $HOME, %PATH%, `ticks`, $(date), C:\\Program Files\\x, 'single' and \"double\" quotes";
  const completed = writeNode({
    nodes: { analysis: { status: 'completed' } },
    node_summaries: { analysis: { status: 'completed', summary: note, decisions: [{ decision: 'Patch the tokenizer', rationale: 'smallest change' }] } },
  });
  check(`a summary no shell may touch lands byte for byte (${route})`, completed.code === 0 && readState().node_summaries?.analysis?.summary === note, show(completed));

  // --- the gate -------------------------------------------------------------
  const briefed = call('gate-brief', [flag('state', statePath), '--node=approval', '--json']);
  const picker = json(briefed.stdout);
  check('gate-brief --json prints the picker', briefed.code === 0 && picker?.ok === true && picker.options?.length >= 2 && picker.options[0].recommended === true, show(briefed));

  // The run as it stands at its gate, for the rounds of printed commands below.
  const rounds = [
    { name: 'no space', root: path.join(scratch, 'plain', 'maister'), project: path.join(scratch, 'plain-project') },
    { name: 'a space', root: pluginRoot, project: path.join(scratch, 'printed project') },
    { name: 'shell characters', root: path.join(scratch, "dana's", 'maister'), project: path.join(scratch, 'a$(exit)&b;c') },
  ];
  for (const round of rounds) {
    fs.cpSync(project, round.project, { recursive: true });
    if (round.root !== pluginRoot) fs.cpSync(SOURCE_PLUGIN, round.root, { recursive: true });
  }

  // --- the dashboard projection --------------------------------------------
  const dataFile = path.join(runDir, 'dashboard-data.js');
  const dataText = fs.existsSync(dataFile) ? fs.readFileSync(dataFile, 'utf8') : '';
  const prefix = 'window.MAISTER_DATA = ';
  const data = dataText.startsWith(prefix) && dataText.endsWith(';\n') ? json(dataText.slice(prefix.length, -2)) : null;
  check('the dashboard projection is published and parses', data !== null, dataText.slice(0, 200) || `${dataFile} is missing`);
  check('the projection reads the type from the task path', data?.task?.type === 'development' && data?.task?.path === runRelative, JSON.stringify(data?.task));

  // --- resume-check ---------------------------------------------------------
  const resumed = call('resume-check', [flag('state', statePath)]);
  const report = json(resumed.stdout);
  check('resume-check accepts the run', resumed.code === 0 && report?.ok === true && report.workflow?.name === 'development', show(resumed));
  const waiting = call('resume-check', []);
  check('resume-check with no state answers from the project root', waiting.code === 0 && Array.isArray(json(waiting.stdout)?.waiting), show(waiting));
  let viewer = null;
  try {
    viewer = report?.dashboard ? fileURLToPath(report.dashboard) : null;
  } catch {
    viewer = null;
  }
  check('the dashboard link is a file:// URL to the viewer in the run', viewer !== null && path.resolve(viewer) === path.join(runDir, 'dashboard.html') && fs.existsSync(viewer), String(report?.dashboard));

  // --- subrun-path ----------------------------------------------------------
  const placed = call('subrun-path', [flag('state', statePath), '--node=research']);
  const child = json(placed.stdout);
  check('subrun-path names the child directory with /, under the project root',
    placed.code === 0 && child?.ok === true && /^\.maister\/tasks\/research\/[^/\\]+-research$/.test(child.task_path ?? '') && child.existing === 'absent', show(placed));

  // --- subrun-handoff -------------------------------------------------------
  // A node that starts no child: the verb reads the run from a path holding a
  // space and refuses as JSON on stdout, writing nothing.
  const before = fs.readFileSync(statePath, 'utf8');
  const handed = call('subrun-handoff', [flag('state', statePath), '--node=analysis']);
  check('subrun-handoff refuses a node that is no sub-run as JSON, from a path holding a space, writing nothing',
    handed.code === 1 && json(handed.stdout)?.code === 'subrun-path-not-a-subrun' && fs.readFileSync(statePath, 'utf8') === before, show(handed));

  // --- dispatch-model -------------------------------------------------------
  const modelled = call('dispatch-model', [flag('state', statePath), '--agent=task-classifier,gap-analyzer', '--host=claude']);
  check('dispatch-model prints one line per agent from a run in a path holding a space',
    modelled.code === 0 && modelled.stdout === 'task-classifier: model haiku, effort high — source: shipped agents.task-classifier, tier light\n'
      + 'gap-analyzer: model omit, effort omit — source: shipped default\n', show(modelled));

  // --- import -----------------------------------------------------------------
  const source = path.join(project, 'context pack');
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(path.join(source, 'screen.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]));
  const imported = call('import', [flag('state', statePath), '--to=analysis/work-context', flag('from', source)]);
  const copy = json(imported.stdout);
  const landed = path.join(runDir, 'analysis', 'work-context', 'context pack', 'screen.png');
  check('import copies a folder holding a space, byte for byte, and reports it with /',
    imported.code === 0 && copy?.copied?.[0]?.to === 'analysis/work-context/context pack' && fs.existsSync(landed)
      && Buffer.compare(fs.readFileSync(landed), fs.readFileSync(path.join(source, 'screen.png'))) === 0, show(imported));

  // --- the documentation check ---------------------------------------------
  // Run from the project root with no flag, as docs-operator and the quick
  // skills run it; the documentation holds a folder whose name has a space.
  const docs = path.join(project, '.maister', 'docs');
  fs.mkdirSync(path.join(docs, 'ops notes'), { recursive: true });
  fs.writeFileSync(path.join(docs, 'ops notes', 'runbook.md'), '# Runbook\n');
  fs.writeFileSync(path.join(docs, 'INDEX.md'), '# Documentation Index\n\n## Project documentation\n\n### Runbook (`ops notes/runbook.md`)\nHow to recover the service. Open when something is down.\n');
  const checked = call(null, [], null, docsCheck);
  const docsReport = json(checked.stdout);
  check('docs-check reads the project\'s documentation from a path holding a space', checked.code === 0 && docsReport?.ok === true && docsReport.entries === 1, show(checked));

  // --- the standard candidate store -----------------------------------------
  // Run from the project root as standards-update runs it: a run folder from
  // before the store folded in, one candidate applied and one dismissed (with a
  // reason holding spaces) by their store ids, and the run read by name through
  // a --run path holding a space; then a run of this version filed and its
  // close printed through the same kind of path. Each dated verb is judged on a
  // fixed day, so the runs stay inside their window.
  const candidateRun = path.join(project, '.maister', 'tasks', 'development', '2026-01-05-candidate run');
  const today = '--today=2026-01-10';
  fs.mkdirSync(candidateRun, { recursive: true });
  fs.writeFileSync(path.join(candidateRun, 'standard-candidates.json'), JSON.stringify({ candidates: [
    { id: 'typed-errors', label: 'Typed errors', line: '- Raise typed errors', destination: 'standards/global/errors.md' },
    { id: 'small-modules', label: 'Small modules', line: '- Keep modules small — why: they grew', destination: 'standards/global/conventions.md' },
  ] }));
  const found = json(call('latest', [today], null, candidatesLookup).stdout);
  const queued = json(call('queue', ['--json', today], null, candidatesLookup).stdout);
  const ids = Object.fromEntries((queued?.queue ?? []).map(each => [each.label, each.id]));
  const marked = call('applied', [`--id=${ids['Typed errors']}`, today], null, candidatesLookup);
  const dismissed = call('dismiss', [`--id=${ids['Small modules']}`, flag('reason', 'not a rule here'), flag('by', 'A Person'), today], null, candidatesLookup);
  const after = json(call('latest', [today], null, candidatesLookup).stdout);
  const named = json(call('show', [flag('run', candidateRun), today], null, candidatesLookup).stdout);
  check('the candidate store folds in a run under a path holding a space, queues it, records one applied and one dismissed',
    found?.run?.name === '2026-01-05-candidate run' && queued?.queue?.some(each => each.rule === 'Keep modules small')
      && marked.code === 0 && dismissed.code === 0 && json(dismissed.stdout)?.dismissed?.[0] === ids['Small modules']
      && after?.run === null && named?.run?.name === '2026-01-05-candidate run' && named.candidates.length === 0
      && named.closed?.dismissed >= 1, show(dismissed));
  const filedRun = path.join(project, '.maister', 'tasks', 'development', '2026-01-06-filed run');
  fs.mkdirSync(filedRun, { recursive: true });
  fs.writeFileSync(path.join(filedRun, 'standard-candidates.json'), JSON.stringify({ version: 3, candidates: [
    { id: 'c1', label: 'Atomic writes', line: '- Write files whole — why: torn files', destination: 'standards/global/files.md', evidence: 'group 1' },
  ] }));
  const filed = call('file', [flag('run', filedRun)], null, candidatesLookup);
  const closeLines = call('close', [flag('run', filedRun), today], null, candidatesLookup);
  check('the candidate store files a run under a path holding a space and prints its close',
    filed.code === 0 && json(filed.stdout)?.filed?.length === 1
      && fs.existsSync(path.join(project, '.maister', 'standard-candidates', '.gitattributes'))
      && closeLines.code === 0 && closeLines.stdout.startsWith('Standard candidates of development/2026-01-06-filed run')
      && closeLines.stdout.includes('Atomic writes → standards/global/files.md'), show(closeLines));

  // A lesson recorded with the file and rule it went into, the closed list read
  // back, a decisions file checked and an edits file tried then applied: the
  // rules file, the heading, the person and both handed-in files hold a space.
  const rulesFile = '.maister/docs/ops notes/files.md';
  const rulesPath = path.join(project, ...rulesFile.split('/'));
  fs.writeFileSync(rulesPath, '## Files\n\n### Atomic writes\n\nWrite files whole.\n');
  const filedId = json(filed.stdout)?.filed?.[0];
  const placedLesson = call('applied', [`--id=${filedId}`, flag('file', rulesFile), flag('rule', 'Atomic writes'), flag('by', 'A Person'), today], null, candidatesLookup);
  const closedList = json(call('queue', ['--json', '--closed', today], null, candidatesLookup).stdout);
  const placedRecord = closedList?.closed_candidates?.find(each => each.id === filedId)?.closed;
  check('applied records the file, the rule and the person, each holding a space, and queue --json --closed lists the record',
    placedLesson.code === 0 && placedRecord?.file === rulesFile && placedRecord.rule === 'Atomic writes' && placedRecord.by === 'A Person'
      && Array.isArray(closedList.queue) && closedList.closed?.applied >= 2, show(placedLesson));
  const handedIn = path.join(project, 'handed in');
  fs.mkdirSync(handedIn, { recursive: true });
  const decisionsFile = path.join(handedIn, 'decisions.json');
  const decisionsOut = path.join(handedIn, 'decisions report.json');
  fs.writeFileSync(decisionsFile, JSON.stringify({ version: 1, decisions: [
    { id: filedId, decision: 'apply', by: 'A Person' },
    { id: 'no-such-id', decision: 'dismiss', by: 'A Person', reason: 'not a rule here' },
  ] }));
  const decided = call('decisions', [flag('decisions', decisionsFile), flag('out', decisionsOut), today], null, candidatesLookup);
  const decidedReport = json(decided.stdout);
  check('the decisions check reads a file under a path holding a space, leaves out what the store judges differently and writes its report',
    decided.code === 0 && decidedReport?.ok === true && decidedReport.left_out.map(each => each.code).join() === 'already-applied,unknown-id'
      && fs.existsSync(decisionsOut) && JSON.stringify(json(fs.readFileSync(decisionsOut, 'utf8'))) === JSON.stringify(decidedReport), show(decided));
  const editsFile = path.join(handedIn, 'edits.json');
  fs.writeFileSync(editsFile, JSON.stringify({ version: 1, edits: [
    { file: rulesFile, rule: 'Atomic writes', base: '### Atomic writes\n\nWrite files whole.', text: '### Atomic writes\n\nWrite a file whole, through a rename.', by: 'A Person' },
    { file: rulesFile, rule: 'Temporary files', base: '### Temporary files\n\nRemove them.', text: null, by: 'A Person' },
  ] }));
  const tried = call('edits', [flag('edits', editsFile), '--check'], null, standardsResolver);
  const triedReport = json(tried.stdout);
  const untouched = fs.readFileSync(rulesPath, 'utf8').includes('Write files whole.');
  const edited = call('edits', [flag('edits', editsFile)], null, standardsResolver);
  const editedReport = json(edited.stdout);
  check('the edits verb checks an edits file under a path holding a space without writing, then writes the edit that still matches and reports the other',
    tried.code === 0 && triedReport?.check === true && triedReport.applied.length === 1 && untouched
      && edited.code === 0 && editedReport?.files?.[0] === rulesFile && editedReport.refused.map(each => each.code).join() === 'edit-rule-missing'
      && fs.readFileSync(rulesPath, 'utf8') === '## Files\n\n### Atomic writes\n\nWrite a file whole, through a rename.\n', show(edited));

  // --- the standards groups resolver ------------------------------------------
  // Run from the project root as init runs it, with the project's own standards
  // folder `cli tools` (a name with a space). The list values are in double
  // quotes on every shell, the one quote cmd.exe takes, never through `flag()`.
  fs.mkdirSync(path.join(project, '.maister', 'docs', 'standards', 'cli tools'), { recursive: true });
  fs.writeFileSync(path.join(project, '.maister', 'docs', 'standards', 'cli tools', 'notes.md'), '# Notes\n');
  const cliGroups = call('groups', ['--kind=cli', '--data="sqlite"', '--signals="command-entry,database"'], null, standardsResolver);
  const cliReport = json(cliGroups.stdout);
  const cliIds = new Set((cliReport?.recommended ?? []).map(each => each.id));
  check('the standards groups resolver recommends the cli groups and finds a project folder with a space',
    cliGroups.code === 0 && cliReport?.ok === true && cliIds.has('cli') && cliIds.has('data')
      && (cliReport.present ?? []).some(each => each.id === 'cli tools' && each.custom === true), show(cliGroups));
  const libraryGroups = call('groups', ['--kind=library', '--data=""', '--signals=""'], null, standardsResolver);
  const libraryReport = json(libraryGroups.stdout);
  check('the standards groups resolver takes empty list values on every shell: no data group',
    libraryGroups.code === 0 && libraryReport?.ok === true && !(libraryReport.recommended ?? []).some(each => each.id === 'data')
      && Array.isArray(libraryReport.profile?.fields?.data) && libraryReport.profile.fields.data.length === 0, show(libraryGroups));
  // The two-word verb reaches the script as two words on every shell: the call line holds it unquoted, as the other verbs' call lines do.
  const addedGroup = call('built-in candidates', ['--add-groups="cli"'], null, standardsResolver);
  const addedReport = json(addedGroup.stdout);
  check('the standards built-in candidates verb adds the cli group from its flag and proposes cli/output.md',
    addedGroup.code === 0 && addedReport?.ok === true && JSON.stringify(addedReport.groups?.adding) === '["cli"]'
      && (addedReport.candidates ?? []).some(each => each.action === 'add' && each.home?.path === 'cli/output.md'), show(addedGroup));
  const noGroupAdded = call('built-in candidates', ['--add-groups=""'], null, standardsResolver);
  const noGroupReport = json(noGroupAdded.stdout);
  check('the standards built-in candidates verb takes an empty add-groups value on every shell: no group added',
    noGroupAdded.code === 0 && noGroupReport?.ok === true && JSON.stringify(noGroupReport.groups?.adding) === '[]', show(noGroupAdded));

  // --- standards discovery's checks -------------------------------------------
  // The findings check takes a scanner's file by a path holding a space; the
  // file holds a backtick, a `$` and a Windows path, which never pass through
  // the shell. The external sources check runs from the project root, whatever
  // `gh` the machine has, and finds a CI workflow there.
  const findingsFile = path.join(scratch, 'scan output', 'config.yml');
  fs.mkdirSync(path.dirname(findingsFile), { recursive: true });
  fs.writeFileSync(findingsFile, [
    'findings:',
    '  - category: "global/naming"',
    '    standard_name: "Template strings"',
    '    description: "Build strings with `${name}`, paths like C:\\\\work"',
    '    confidence: 80',
    '    evidence: [".eslintrc.json:4: prefer-template"]',
    '    source: config',
    '    examples: []',
    '',
  ].join('\n'));
  const findings = call(null, [quote(findingsFile)], null, findingsCheck);
  const findingsReport = json(findings.stdout);
  check('the findings check reads a scanner file from a path holding a space', findings.code === 0 && findingsReport?.ok === true && findingsReport.findings === 1, show(findings));
  fs.mkdirSync(path.join(project, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(project, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  const sources = call(null, [], null, externalSources);
  const sourcesReport = json(sources.stdout);
  check('the external sources check reports gh as a state and finds CI from a path holding a space',
    sources.code === 0 && ['available', 'not-installed', 'not-signed-in'].includes(sourcesReport?.github)
      && sourcesReport.scan === true && sourcesReport.ci.includes('.github/workflows/ci.yml'), show(sources));

  // --- the project profile --------------------------------------------------
  // As init sends it: the JSON in the profile file beside config.yml, named by
  // its project-relative path, so no shell quotes it; the file gone once written.
  const profileFile = path.join(project, '.maister', '.project-profile.json');
  fs.writeFileSync(profileFile, JSON.stringify({ kind: 'cli', runtime: "node 20 'lts' $HOME `x`", data: [] }));
  const profiled = call('project-profile', [flag('patch-file', '.maister/.project-profile.json')]);
  const profileReport = json(profiled.stdout);
  const configText = fs.existsSync(path.join(project, '.maister', 'config.yml')) ? fs.readFileSync(path.join(project, '.maister', 'config.yml'), 'utf8') : '';
  check('project-profile reads the profile file from a path holding a space, its JSON untouched by the shell',
    profiled.code === 0 && profileReport?.action === 'created' && configText.includes("runtime: \"node 20 'lts' $HOME `x`\"")
      && !fs.existsSync(profileFile), show(profiled));

  // --- the hooks ------------------------------------------------------------
  // Each hook is started from its `hooks.json` entry the way the host starts
  // it: `${CLAUDE_PLUGIN_ROOT}` replaced by the plugin root and the exec-form
  // entry (`command` plus `args`) spawned directly, no shell between. The host
  // sets CLAUDE_PROJECT_DIR for a hook, in the platform's own spelling.
  const registry = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'hooks', 'hooks.json'), 'utf8')).hooks;
  const entries = Object.values(registry).flat().flatMap(group => group.hooks);
  const entryFor = script => entries.find(entry => [entry.command, ...(entry.args ?? [])].some(part => part.includes(`/hooks/${script}`)));
  function hook(script, input, root = pluginRoot, cwd = project) {
    const expand = text => text.replaceAll('${CLAUDE_PLUGIN_ROOT}', root);
    const entry = entryFor(script);
    if (!entry) return { code: null, stdout: '', stderr: `hooks.json registers no ${script}`, line: script };
    const [command, args] = [expand(entry.command), (entry.args ?? []).map(expand)];
    const result = spawnSync(command, args, { input, cwd, env: { ...env, CLAUDE_PROJECT_DIR: cwd }, encoding: 'utf8' });
    return {
      code: result.error ? null : result.status,
      stdout: result.stdout ?? '',
      stderr: result.error ? result.error.message : result.stderr,
      line: [command, ...args].join(' '),
    };
  }

  const edition = hook('edition-check.mjs', JSON.stringify({ hook_event_name: 'SessionStart', cwd: project }));
  check('edition-check: one edition, exit 0 and silent', edition.code === 0 && edition.stdout === '', show(edition));

  // post-compact-reminder speaks only when the project holds `.maister/tasks`,
  // which this one does, read through the platform's spelling of the path.
  for (const script of ['skill-invocation-reminder.mjs', 'post-compact-reminder.mjs']) {
    const reminder = hook(script, JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup' }));
    const out = json(reminder.stdout);
    check(`${script}: exit 0 with additional context`, reminder.code === 0 && typeof out?.hookSpecificOutput?.additionalContext === 'string', show(reminder));
  }

  // After a compaction the reminder names the command that prints the engine
  // skill, by the engine's absolute path in this plugin copy, quoted since the
  // path holds a space. The host may start the script through the copy's real
  // path, so either spelling of it is the copy, written with `/` on Windows too.
  const compacted = hook('post-compact-reminder.mjs', JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact' }));
  const compactContext = json(compacted.stdout)?.hookSpecificOutput?.additionalContext ?? '';
  const skillPaths = [...new Set([pluginRoot, fs.realpathSync(pluginRoot), fs.realpathSync.native(pluginRoot)])]
    .map(root => `node '${path.join(root, 'skills', 'workflow-engine', 'scripts', 'workflow.mjs').split(path.sep).join('/')}' reference --at=SKILL.md`);
  check('post-compact-reminder.mjs: names the command that prints the engine skill, its path quoted', skillPaths.some(skill => compactContext.includes(skill)), show(compacted));

  const guard = (agent, command) => hook('block-destructive-commands.mjs', JSON.stringify({
    hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...(agent ? { agent_type: agent } : {}),
  }));
  const main = guard(null, 'git stash');
  check('guard: the main agent is let through', main.code === 0 && main.stdout === '', show(main));
  const allowed = guard('test-suite-runner', 'git stash');
  check('guard: a whitelisted subagent is let through', allowed.code === 0 && allowed.stdout === '', show(allowed));
  const denied = guard('code-risk-review', 'git reset --hard HEAD');
  check('guard: a subagent\'s destructive command is denied', denied.code === 0 && json(denied.stdout)?.hookSpecificOutput?.permissionDecision === 'deny', show(denied));

  // --- the commands as printed ------------------------------------------------
  // Nothing below builds a path or adds a quote: each line comes out of a hook's
  // or a verb's output, its placeholder filled, and goes to the shell whole.
  for (const round of rounds) {
    if (shellName === 'cmd' && round.name !== 'no space') continue;
    if (round.name === 'no space' && /\s/.test(round.project + round.root)) {
      process.stdout.write(`skip  the round of printed commands with no space: the temp directory ${scratch} holds one\n`);
      continue;
    }
    const context = (script, source) => json(hook(script, JSON.stringify({ hook_event_name: 'SessionStart', source }), round.root, round.project).stdout)?.hookSpecificOutput?.additionalContext ?? '';
    /** Run the command `pattern` captures in `text`, `fill` replacing its placeholder, and check what it answers. */
    const printed = (what, text, pattern, passes, fill = line => line) => {
      const found = pattern.exec(text)?.[1];
      const name = `printed, ${round.name}: ${what}`;
      if (found === undefined) return check(name, false, `no command matches ${pattern} in:\n${text}`) && null;
      const line = fill(found);
      if (shellName === 'cmd' && line.includes("'")) return null;
      const result = runLine(line, round.project);
      check(name, result.code === 0 && passes(result), show(result));
      return result;
    };
    const printsSkill = result => result.stdout.startsWith('== skills/workflow-engine/SKILL.md');

    const started = context('skill-invocation-reminder.mjs', 'startup');
    printed('the session start\'s script call', started, /run each of its scripts as `([^`]+)`/, result => json(result.stdout)?.definition === '.maister/workflows/development.yml',
      line => `${line.replace('…', 'skills/workflow-engine/scripts/workflow.mjs')} locate --name=development`);
    printed('the session start\'s reference call', started, /a section of one, with `([^`]+)`/, result => result.stdout.includes('Node conventions'),
      line => line.replace('<file> § <section>', 'references/node-conventions.md § Node conventions'));
    printed('the call after a compaction', context('post-compact-reminder.mjs', 'compact'), /prints the workflow engine skill whole, `([^`]+)`/, printsSkill);

    // The gate is next, so the resume names its brief and the brief the calls that ask it.
    const state = path.join(round.project, ...runRelative.split('/'), 'orchestrator-state.yml');
    const verb = (name, ...flags) => spawnSync(process.execPath, [path.join(round.root, 'skills', 'workflow-engine', 'scripts', 'workflow.mjs'), name, `--state=${state}`, ...flags], { cwd: round.project, env, encoding: 'utf8' }).stdout;
    const step = json(verb('resume-check'))?.step_call ?? '';
    const brief = printed('resume-check\'s step_call', step, /^(node .+)$/, result => /^## Gate: approval/m.test(result.stdout))?.stdout ?? '';
    printed('node-brief\'s engine skill call', brief, /^engine skill: print it whole now with (node .+? reference --at=SKILL\.md)/m, printsSkill);
    // A line that opens at the verb is run as the skill says: after the engine the same brief names.
    const named = /(node .+?) reference --at=SKILL\.md/.exec(brief)?.[1];
    printed('node-brief\'s details call', brief, /^details: (gate-brief .+)$/m, result => result.stdout.includes('"questions"'), line => `${named} ${line}`);
    const made = printed('run-context\'s scratch folder call', verb('run-context', '--node=analysis'), /in the directory (node .+?) makes and prints/, result => fs.existsSync(result.stdout.trim()),
      line => line.replace('<what it holds>', 'probe'));
    // The folder it printed, put into a command as it stands, with the quotes it needs.
    if (made !== null && made.code === 0) {
      const helper = `${made.stdout.trim()}/probe.mjs`;
      fs.writeFileSync(helper, "process.stdout.write('ran');\n");
      const ran = runLine(`node ${/[\s$]/.test(helper) ? `'${helper}'` : helper}`, round.project);
      check(`printed, ${round.name}: a script in the scratch folder`, ran.code === 0 && ran.stdout === 'ran', show(ran));
    }
  }

  // --- line endings -----------------------------------------------------------
  const carried = [...walk(path.join(SOURCE_PLUGIN, 'hooks')), ...walk(path.join(SOURCE_PLUGIN, 'skills', 'workflow-engine', 'scripts')), ...walk(path.join(SOURCE_PLUGIN, 'skills', 'docs-manager', 'scripts')), ...walk(path.join(SOURCE_PLUGIN, 'skills', 'standards-update', 'scripts')), ...walk(path.join(SOURCE_PLUGIN, 'lib'))]
    .filter(file => /\.(sh|mjs|json)$/.test(file) && fs.readFileSync(file, 'utf8').includes('\r'));
  check('the checked-out hooks and engine scripts carry no CR', carried.length === 0, carried.join('\n'));
} catch (err) {
  check('the smoke ran to the end', false, err.stack);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

process.stdout.write(`\n${failed ? `${failed} check(s) failed` : 'all checks passed'} under ${shellName}\n`);
process.exitCode = failed ? 1 : 0;

/** Git Bash on Windows, where `bash` on PATH may be WSL's launcher; else bash on PATH. */
function bashPath() {
  if (WINDOWS) {
    const candidates = [process.env.MAISTER_BASH, path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe')];
    return candidates.find(candidate => candidate && fs.existsSync(candidate)) ?? null;
  }
  return spawnSync('bash', ['-c', 'exit 0']).status === 0 ? 'bash' : null;
}

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(file);
    else yield file;
  }
}
