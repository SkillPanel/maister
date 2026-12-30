/**
 * Shared scaffolding for the engine verb tests.
 *
 * Every verb runs the way a driver runs it — `node workflow.mjs <verb>`, the
 * patch or request on stdin — so what is asserted is the verb's contract (exit
 * code, stdout, stderr, the files it leaves), never a module's internals. Most
 * calls run in a worker that keeps the engine's modules loaded, the rest in a
 * process each; `warm-engine.mjs` says which, and a test cannot tell. Each test
 * works in its own scratch copy under the OS temp directory; the committed
 * fixtures are never written to.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { after, before } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { parse } from '../plugins/maister/skills/workflow-engine/scripts/lib/state-read.mjs';
import { OWN_SESSION_VARIABLES } from '../plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs';
import { isContextBlock } from '../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { projectRootOf } from '../plugins/maister/lib/run-dirs.mjs';
import { slashPath } from '../plugins/maister/lib/shell-path.mjs';
import { keepWarm, warmCall } from './warm-engine.mjs';
import { unmetNeeds } from '../plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs';

// A test that calls the engine in process runs in this one, whose cwd is this
// repository: with the id of the session the suite was started from, it would
// write that session's pointer and markers into the repository's own `.maister`.
for (const variable of Object.values(OWN_SESSION_VARIABLES)) delete process.env[variable];

/**
 * No child of the suite opens a browser: the freeze and a resume check open the
 * run's dashboard, and a published html mockup turn its gallery, unless this is
 * set. Set on the suite's own environment, so a test that spawns a child without
 * `isolated` inherits it too; a test of the opener lays its own environment over
 * it, with `MAISTER_OPENER` naming a fake opener.
 */
process.env.MAISTER_NO_OPEN = '1';

/**
 * No child of the suite starts npx: a mockup turn's `begin` probes for
 * `npx playwright cli` unless this is set. A test of the probe lays '' over it.
 */
process.env.MAISTER_NO_NPX_PROBE = '1';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ENGINE_DIR = path.join(ROOT, 'plugins/maister/skills/workflow-engine');
export const ENGINE = path.join(ENGINE_DIR, 'scripts/workflow.mjs');
keepWarm(ENGINE);
keepWarm(path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs'));
export const FIXTURES = path.join(ROOT, 'tests/fixtures');
export const SAMPLE = path.join(FIXTURES, 'definitions/sample.yml');
export const DECLARED = path.join(FIXTURES, 'definitions/declared-outputs.yml');

/**
 * An empty Claude Code config directory every child process sees, so the
 * engine's edition check reads fixture settings or none — never the operator's
 * own `~/.claude`. Removed when the test process exits.
 */
const EMPTY_CONFIG = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-config-'));
process.on('exit', () => fs.rmSync(EMPTY_CONFIG, { recursive: true, force: true }));
// opencode reads its skills and plugin cache from the XDG homes; a scratch run
// gets empty ones, so it never reads the operator's.
const EMPTY_XDG_CONFIG = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-xdg-config-'));
const EMPTY_XDG_CACHE = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-xdg-cache-'));
process.on('exit', () => {
  fs.rmSync(EMPTY_XDG_CONFIG, { recursive: true, force: true });
  fs.rmSync(EMPTY_XDG_CACHE, { recursive: true, force: true });
});

/**
 * The person every child process answers as. The writer stamps an answer that
 * names nobody with `git config user.name`, falling back to the login name, so
 * each child reads an empty git config and this login name — never the
 * operator's own.
 */
export const OPERATOR = 'tester';
const GIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-git-'));
process.on('exit', () => fs.rmSync(GIT_HOME, { recursive: true, force: true }));
const EMPTY_GIT_CONFIG = path.join(GIT_HOME, 'gitconfig');
fs.writeFileSync(EMPTY_GIT_CONFIG, '');

/**
 * The bash that runs a shell script: `MAISTER_BASH` when set, then Git's own
 * `bash.exe` on Windows, where `bash` on PATH may be WSL's launcher, then
 * `bash` on PATH.
 */
export function bashPath() {
  if (process.env.MAISTER_BASH) return process.env.MAISTER_BASH;
  if (process.platform === 'win32') {
    const gitBash = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe');
    if (fs.existsSync(gitBash)) return gitBash;
  }
  return 'bash';
}

/** A build's root, its engine kept warm: no test writes to a build it was given. */
function built(root) {
  keepWarm(path.join(root, 'skills/workflow-engine/scripts/workflow.mjs'));
  return root;
}

/** The Copilot CLI build `variantRoot` returns, once made or found. */
let variant = null;

/**
 * The root of a Copilot CLI build of the plugin, for a test that checks what
 * the build ships. `MAISTER_TEST_VARIANT` names one made already (`make test`
 * builds once for every test file); without it, the build runs once per test
 * process into a fresh folder under the OS temp directory, removed on exit.
 * The path comes back resolved: on macOS the temp directory is a symlink, and
 * the hooks and the engine report their own location resolved, so a path
 * built from an unresolved root would fail every comparison with what they
 * print. A function rather than a constant, so a test file that never asks
 * for the build never makes one.
 */
export function variantRoot() {
  if (variant !== null) return variant;
  const given = process.env.MAISTER_TEST_VARIANT;
  if (given) {
    if (!fs.existsSync(path.join(given, '.claude-plugin/plugin.json'))) {
      throw new Error(`MAISTER_TEST_VARIANT=${given} holds no .claude-plugin/plugin.json; it names no Copilot CLI build`);
    }
    variant = built(fs.realpathSync(given));
    return variant;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-variant-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const slash = file => file.split(path.sep).join('/');
  const out = path.join(dir, 'copilot');
  const result = spawnSync(bashPath(), [slash(path.join(ROOT, 'platforms/copilot-cli/build.sh')), '--out', slash(out)], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`the Copilot CLI build exited ${result.status}: ${result.stderr}`);
  variant = built(fs.realpathSync(out));
  return variant;
}

/** The Codex build `codexRoot` returns, once made or found. */
let codexVariant = null;

/**
 * The root of a Codex build of the plugin, the twin of `variantRoot`: for a
 * test that checks what the Codex build ships, or reaches Codex behaviour
 * through the engine it carries, whose stamp is Codex's.
 * `MAISTER_TEST_CODEX_VARIANT` names one made already (`make test` builds
 * once for every test file); without it, the build runs once per test process
 * into a fresh folder under the OS temp directory, removed on exit. The path
 * comes back resolved, as `variantRoot`'s does.
 */
export function codexRoot() {
  if (codexVariant !== null) return codexVariant;
  const given = process.env.MAISTER_TEST_CODEX_VARIANT;
  if (given) {
    if (!fs.existsSync(path.join(given, '.codex-plugin/plugin.json'))) {
      throw new Error(`MAISTER_TEST_CODEX_VARIANT=${given} holds no .codex-plugin/plugin.json; it names no Codex build`);
    }
    codexVariant = built(fs.realpathSync(given));
    return codexVariant;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-codex-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const slash = file => file.split(path.sep).join('/');
  const out = path.join(dir, 'codex');
  const result = spawnSync(bashPath(), [slash(path.join(ROOT, 'platforms/codex/build.sh')), '--out', slash(out)], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`the Codex build exited ${result.status}: ${result.stderr}`);
  codexVariant = built(fs.realpathSync(out));
  return codexVariant;
}

/** The engine script of the Codex build, `codexRoot`'s `workflow.mjs`. */
export function codexEngine() {
  return path.join(codexRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
}

/** The Antigravity CLI build `agyRoot` returns, once made or found. */
let agyVariant = null;

/**
 * The root of an Antigravity CLI build of the plugin, the twin of `codexRoot`:
 * for a test that checks what the agy build ships, or reaches the agy
 * behaviour through the engine it carries, whose stamp is agy's.
 * `MAISTER_TEST_AGY_VARIANT` names one made already (`make test` builds once
 * for every test file); without it, the build runs once per test process into
 * a fresh folder under the OS temp directory, removed on exit. The path comes
 * back resolved, as `variantRoot`'s does.
 */
export function agyRoot() {
  if (agyVariant !== null) return agyVariant;
  const given = process.env.MAISTER_TEST_AGY_VARIANT;
  if (given) {
    if (!fs.existsSync(path.join(given, 'plugin.json')) || !fs.existsSync(path.join(given, 'hooks.json'))) {
      throw new Error(`MAISTER_TEST_AGY_VARIANT=${given} holds no root plugin.json and hooks.json; it names no Antigravity CLI build`);
    }
    agyVariant = built(fs.realpathSync(given));
    return agyVariant;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-agy-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const slash = file => file.split(path.sep).join('/');
  const out = path.join(dir, 'agy');
  const result = spawnSync(bashPath(), [slash(path.join(ROOT, 'platforms/agy/build.sh')), '--out', slash(out)], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`the Antigravity CLI build exited ${result.status}: ${result.stderr}`);
  agyVariant = built(fs.realpathSync(out));
  return agyVariant;
}

/** The engine script of the Antigravity CLI build, `agyRoot`'s `workflow.mjs`. */
export function agyEngine() {
  return path.join(agyRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
}

/** The opencode build `opencodeRoot` returns, once made or found. */
let opencodeVariant = null;

/**
 * The root of an opencode build of the plugin, the twin of `codexRoot`: for a
 * test that checks what the opencode build ships, or reaches opencode behaviour
 * through the engine it carries, whose stamp is opencode's.
 * `MAISTER_TEST_OPENCODE_VARIANT` names one made already (`make test` builds
 * once for every test file); without it, the build runs once per test process
 * into a fresh folder under the OS temp directory, removed on exit. The path
 * comes back resolved, as `codexRoot`'s does.
 */
export function opencodeRoot() {
  if (opencodeVariant !== null) return opencodeVariant;
  const given = process.env.MAISTER_TEST_OPENCODE_VARIANT;
  if (given) {
    if (!fs.existsSync(path.join(given, 'package.json'))) {
      throw new Error(`MAISTER_TEST_OPENCODE_VARIANT=${given} holds no package.json; it names no opencode build`);
    }
    opencodeVariant = built(fs.realpathSync(given));
    return opencodeVariant;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opencode-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const slash = file => file.split(path.sep).join('/');
  const out = path.join(dir, 'opencode');
  const result = spawnSync(bashPath(), [slash(path.join(ROOT, 'platforms/opencode/build.sh')), '--out', slash(out)], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`the opencode build exited ${result.status}: ${result.stderr}`);
  opencodeVariant = built(fs.realpathSync(out));
  return opencodeVariant;
}

/** The engine script of the opencode build, `opencodeRoot`'s `workflow.mjs`. */
export function opencodeEngine() {
  return path.join(opencodeRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
}

/**
 * Run one engine verb. `stdin` is sent as JSON unless it is already a string;
 * `env` is laid over the isolated environment, for a test that supplies its own
 * settings.
 */
export function verb(args, stdin, env = {}, cwd = undefined) {
  return run(ENGINE, args, stdin, env, cwd);
}

/**
 * Publish one message to a dispatch's outbox the way the outbox writer names it:
 * `<outbox>/<dispatch_id>/<seq>-<type>.yml`, the next sequence after what is
 * there. The engine reads an outbox by the file names only (`lib/outbox-files.mjs`),
 * so the body is a plain record of the fields.
 */
export function publishOutbox(outbox, dispatchId, type, fields = {}) {
  const dir = path.join(outbox, dispatchId);
  fs.mkdirSync(dir, { recursive: true });
  const seq = fs.readdirSync(dir).filter(name => /^\d+-[a-z]+\.yml$/.test(name)).length + 1;
  const body = [`type: ${type}`, `dispatch_id: ${dispatchId}`, ...Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`)].join('\n');
  const file = path.join(dir, `${String(seq).padStart(4, '0')}-${type}.yml`);
  fs.writeFileSync(file, `${body}\n`);
  return file;
}

const CHILD_TIMEOUT_MS = 60_000;

/**
 * An environment that makes the destructive-command guard fail while it judges
 * a command: a module loaded before the script makes every `RegExp` test throw.
 */
export const GUARD_FAILS = {
  NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent("RegExp.prototype.test = () => { throw new Error('forced'); };").replaceAll("'", '%27')}`,
};

/**
 * Run a Node script with the isolated environment, an engine call warm when it
 * can be (`warm-engine.mjs`) and anything else as a child: the hooks' tests use
 * it too. With no `cwd` named, an engine call about a run (`--state=`) runs
 * from that run's checkout, the ordinary session in its own project: a session
 * keeps its pointer and markers by the folder its calls run from, so one left in
 * this repository would write them into its `.maister`.
 */
export function run(script, args, stdin, env = {}, cwd = undefined) {
  const input = stdin === undefined ? '' : typeof stdin === 'string' ? stdin : JSON.stringify(stdin);
  const childEnv = isolated(env);
  const folder = cwd ?? checkoutOf(args);
  const late = () => new Error(`${path.basename(script)} ${args.join(' ')} did not exit within ${CHILD_TIMEOUT_MS} ms and was killed`);
  const warm = warmCall({ script, args, input, env: childEnv, own: Object.keys(env), cwd: folder, timeout: CHILD_TIMEOUT_MS });
  if (warm?.timedOut) throw late();
  if (warm !== null) return warm;
  // A child that never exits fails its test instead of holding the whole suite:
  // no verb takes anywhere near this long.
  const result = spawnSync(process.execPath, [script, ...args], { input, encoding: 'utf8', env: childEnv, cwd: folder, timeout: CHILD_TIMEOUT_MS, killSignal: 'SIGKILL' });
  if (result.error?.code === 'ETIMEDOUT') throw late();
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Windows starts no process in a folder whose path is about this long or longer. */
const WINDOWS_CWD_MAX = 240;

/**
 * The checkout of the run an engine call's `--state=` names, or undefined when
 * it names none on disk, or one Windows cannot start a process in.
 */
function checkoutOf(args) {
  const state = args.find(arg => String(arg).startsWith('--state='))?.slice('--state='.length);
  if (!state || !path.isAbsolute(state)) return undefined;
  const root = projectRootOf(path.dirname(state));
  if (process.platform === 'win32' && root.length >= WINDOWS_CWD_MAX) return undefined;
  return fs.existsSync(root) ? root : undefined;
}

/**
 * Run a Node script as a child whose stdin is a pipe this process holds open:
 * `chunks` are written and the pipe is never ended, the writer that once left a
 * verb blocked on stdin for hours. Resolves with the exit code, the signal and
 * the stderr; a child still alive after `deadline` is killed, so the caller
 * sees `signal: 'SIGKILL'` in seconds rather than waiting on it.
 */
export function heldOpen(script, args, chunks = [], env = {}, deadline = 5000) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [script, ...args], { env: isolated(env), stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdout.resume();
    for (const chunk of chunks) child.stdin.write(chunk);
    const timer = setTimeout(() => child.kill('SIGKILL'), deadline);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      child.stdin.destroy();
      resolve({ code, signal, stderr });
    });
  });
}

/**
 * Start one engine verb as a process of its own and go on: the promise of its
 * `{code, stdout, stderr}`. For a test that has several run at the same moment,
 * or that needs the verb in another process than its own.
 */
export function started(args, stdin, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ENGINE, ...args], { env: isolated(env), cwd: checkoutOf(args), stdio: ['pipe', 'pipe', 'pipe'], timeout: CHILD_TIMEOUT_MS, killSignal: 'SIGKILL' });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(stdin === undefined ? '' : JSON.stringify(stdin));
  });
}

/** The environment every child sees: isolated from the operator's own, with `env` laid over it. */
function isolated(env) {
  // An inherited GIT_* variable (a hook's GIT_DIR or GIT_INDEX_FILE, an
  // author) would point a scratch repository's git at the operator's; the
  // ones every child needs are set below, and a test that wants others names
  // its own.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const childEnv = {
    ...inherited,
    CLAUDE_CONFIG_DIR: EMPTY_CONFIG,
    GIT_CONFIG_GLOBAL: EMPTY_GIT_CONFIG,
    GIT_CONFIG_NOSYSTEM: '1',
    USER: OPERATOR,
  };
  delete childEnv.CLAUDE_PROJECT_DIR;
  // A suite run from inside a session would otherwise write that session's run
  // pointer into every scratch project; a test that wants one names its own.
  delete childEnv.CLAUDE_CODE_SESSION_ID;
  // The same for a suite run from inside a Copilot CLI session, under the Copilot build.
  delete childEnv.COPILOT_AGENT_SESSION_ID;
  // The in-flight record stamps the host's process; a test that wants one names its own.
  delete childEnv.CLAUDE_PID;
  // The freeze reads the subagent depth from it; a test that wants one names its own.
  delete childEnv.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH;
  // A suite run from a session that was handed a ladder would freeze it into
  // every scratch run; a test that wants one names its own.
  delete childEnv.MAISTER_SUBAGENTS;
  // A suite run from a session that was handed its asking session would name it
  // in every scratch run's gates and in-flight records; a test that wants one names its own.
  delete childEnv.MAISTER_SESSION_ID;
  // A suite run from inside a Codex session would otherwise name that session
  // in every scratch run of a Codex build; a test that wants one names its own.
  delete childEnv.CODEX_SESSION_ID;
  // Codex names its thread in it; the engine never reads it, and a test that
  // shows so names its own.
  delete childEnv.CODEX_THREAD_ID;
  // Codex names its own version in it; no scratch run should see the
  // operator's, and a test that wants one names its own.
  delete childEnv.CODEX_VERSION;
  // Codex's home is swept for the operator's skills and plugins; a suite run
  // from inside a Codex session would otherwise read that session's, and a
  // test that wants one names its own.
  delete childEnv.CODEX_HOME;
  // A suite run from inside an Antigravity CLI session would otherwise name
  // that conversation in every scratch run of an agy build, and the CLI's
  // other variables (its plugin root among them) would reach the hooks; a
  // test that wants one names its own.
  for (const key of Object.keys(childEnv)) {
    if (key.startsWith('ANTIGRAVITY_')) delete childEnv[key];
  }
  delete childEnv.PLUGIN_ROOT;
  // opencode names its session, its presence and its terminal in these, and the
  // plugin module names its process in the last; no scratch run should see
  // the operator's, and a test that wants one names its own.
  delete childEnv.OPENCODE_SESSION_ID;
  delete childEnv.OPENCODE;
  delete childEnv.OPENCODE_TERMINAL;
  delete childEnv.MAISTER_OPENCODE_PID;
  // The XDG homes, where opencode finds its skills and plugin cache, are empty
  // ones, as CLAUDE_CONFIG_DIR is; a test that wants its own names it.
  childEnv.XDG_CONFIG_HOME = EMPTY_XDG_CONFIG;
  childEnv.XDG_CACHE_HOME = EMPTY_XDG_CACHE;
  return Object.assign(childEnv, env);
}

/**
 * A scratch project holding one run directory, laid out where a real run lives
 * (`<root>/.maister/tasks/<type>/<dated-name>/`) because the projection derives
 * the project root from that depth. `fixture` names a directory under
 * `fixtures/runs/` copied into the run directory; removed when the test ends.
 */
export function scratch(t, { fixture = null, type = 'development', name = '2026-01-05-sample' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-engine-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = sibling({ root }, { type, name });
  if (fixture) fs.cpSync(path.join(FIXTURES, 'runs', fixture), run.dir, { recursive: true });
  return run;
}

/** A scratch project root holding `files` (path → content); removed when the test ends. */
export function scratchTree(t, files = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-standards-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

/** Every file under `dir`, `/`-separated and relative, with its bytes. */
export function snapshot(dir) {
  const found = {};
  const walk = rel => {
    for (const dirent of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = rel === '' ? dirent.name : `${rel}/${dirent.name}`;
      if (dirent.isDirectory()) walk(child);
      else found[child] = fs.readFileSync(path.join(dir, child)).toString('base64');
    }
  };
  walk('');
  return found;
}

/**
 * A scratch copy of the whole plugin tree, for a test that needs a file the
 * engine reads from its own folder — the autonomy policy at
 * `skills/workflow-engine/policy/autonomy-policy.json`, which the loader
 * resolves from the module's location. `policy`, when given, is written there:
 * an object as JSON, a string as it is (a malformed file is a string). `from`
 * names a build's root to copy in place of the source (`codexRoot()`). Returns
 * the copy's `workflow.mjs`, for `run`; removed when the test ends.
 */
export function scratchPlugin(t, { policy, from } = {}) {
  const { root, engine } = copyPlugin(policy, from);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return engine;
}

/** The time the stand-in request writer stamps on the pending marker. */
const STAND_IN_SINCE = '2026-01-05T09:00:00Z';

/**
 * A request writer for an edition that ships none: it writes the document it
 * is handed as JSON and sets the pending marker through the state writer, so
 * what lands in the request file is what the verb handed its writer.
 */
const STAND_IN_WRITER = `import fs from 'node:fs';
import path from 'node:path';
import { writeState, pendingMarker } from './state.mjs';
import { parse } from './state-read.mjs';

export function gateRequest({ state, request }) {
  const gates = path.join(path.dirname(path.resolve(state)), 'gates');
  fs.mkdirSync(gates, { recursive: true });
  fs.writeFileSync(path.join(gates, request.node + '.request.yml'), JSON.stringify(request, null, 2) + '\\n');
  fs.writeFileSync(path.join(gates, 'index.yml'), 'gates: [' + request.node + ']\\n');
  const doc = parse(fs.readFileSync(state, 'utf8'));
  const marker = writeState({ state, patch: {
    orchestrator: { gate_pending: pendingMarker({ node: request.node, since: '${STAND_IN_SINCE}', doc, session: null }) },
    nodes: { [request.node]: { status: 'suspended' } },
  } });
  if (!marker.ok) return { ok: false, changed: [], errors: marker.errors };
  return { ok: true, changed: ['gates/' + request.node + '.request.yml', 'gates/index.yml', 'orchestrator-state.yml'], errors: [] };
}
`;

/**
 * A scratch plugin whose engine can suspend a driven run: the request writer
 * the plugin carries, else the stand-in. Returns the copy's `workflow.mjs`.
 */
export function suspendingEngine(t, options = {}) {
  const engine = scratchPlugin(t, options);
  const module = path.join(path.dirname(engine), 'lib/gate.mjs');
  if (!fs.existsSync(module)) fs.writeFileSync(module, STAND_IN_WRITER);
  return engine;
}

/**
 * The request `gate-request` left for `node`, as plain objects: the stand-in
 * writes it as JSON, an edition's own writer as the state reader's YAML.
 */
export function landedRequest(run, node) {
  const text = fs.readFileSync(path.join(run.dir, 'gates', `${node}.request.yml`), 'utf8');
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(JSON.stringify(parse(text)));
  }
}

/** The scratch copies `sharedPlugin` made in this file, by policy key. */
const sharedPlugins = new Map();

/**
 * The scratch plugin of `scratchPlugin`, shared by every test of one file: a
 * suite that runs many cases against one policy copies the plugin tree once.
 * Call it at the top level of a test file; the copy is made in a top-level
 * `before` and removed in a top-level `after`. A second call with the same
 * policy returns the same handle. The handle's `engine` is the copy's
 * `workflow.mjs`, for `run`, readable once the file's tests have started.
 */
export function sharedPlugin({ policy } = {}) {
  const key = policy === undefined ? 'none' : typeof policy === 'string' ? `text:${policy}` : `json:${JSON.stringify(policy)}`;
  if (sharedPlugins.has(key)) return sharedPlugins.get(key);
  let copy = null;
  const handle = {
    get engine() {
      if (copy === null) throw new Error('sharedPlugin: the copy is made in a top-level before; read engine inside a test');
      return copy.engine;
    },
  };
  sharedPlugins.set(key, handle);
  before(() => {
    copy = copyPlugin(policy);
  });
  after(() => {
    if (copy !== null) fs.rmSync(copy.root, { recursive: true, force: true });
  });
  return handle;
}

/**
 * Copy the plugin tree under a fresh temp root, `policy` written as
 * `scratchPlugin` describes. `from` is the tree copied, the source unless a
 * build's root is given (`codexRoot()`).
 */
function copyPlugin(policy, from = path.join(ROOT, 'plugins/maister')) {
  // Real-pathed, so a path built from it matches what the copied engine resolves from its own location.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-plugin-')));
  const plugin = path.join(root, 'maister');
  fs.cpSync(from, plugin, { recursive: true });
  const engineDir = path.join(plugin, 'skills/workflow-engine');
  if (policy !== undefined) {
    const file = path.join(engineDir, 'policy/autonomy-policy.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof policy === 'string' ? policy : `${JSON.stringify(policy, null, 2)}\n`);
  }
  const engine = path.join(engineDir, 'scripts/workflow.mjs');
  keepWarm(engine, plugin);
  return { root, engine };
}

/**
 * A second run directory in the same scratch project — a sub-run's child sits
 * beside its parent. `path` is the repository-root-relative task path a parent
 * records for it.
 */
export function sibling(run, { type, name }) {
  const relative = `.maister/tasks/${type}/${name}`;
  const dir = path.join(run.root, relative);
  fs.mkdirSync(dir, { recursive: true });
  return { root: run.root, dir, path: relative, name, state: path.join(dir, 'orchestrator-state.yml') };
}

/**
 * Run git in a scratch project with the isolated configuration the engine's
 * children see, a fixed author and no signing, with `env` laid over it; fail
 * loudly on a non-zero exit. Returns stdout.
 */
export function git(root, args, env = {}) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: isolated({
      GIT_AUTHOR_NAME: OPERATOR, GIT_AUTHOR_EMAIL: 'tester@example.com',
      GIT_COMMITTER_NAME: OPERATOR, GIT_COMMITTER_EMAIL: 'tester@example.com',
      ...env,
    }),
  });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} exited ${result.status}: ${result.stderr}`);
  return result.stdout;
}

/**
 * A scratch project that is a git repository: `files` (path to content)
 * written and committed as its first commit, then the run directory beside
 * them, as `scratch` lays it out. The run is not frozen.
 */
export function gitScratch(t, files = {}, options = {}) {
  const run = scratch(t, options);
  git(run.root, ['-c', 'init.defaultBranch=main', 'init', '-q']);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(run.root, file)), { recursive: true });
    fs.writeFileSync(path.join(run.root, file), text);
  }
  // The written files by name: an exclude pathspec for `.maister` makes `git
  // add` exit 1 when the project's .gitignore already ignores it.
  if (Object.keys(files).length > 0) git(run.root, ['add', '--', ...Object.keys(files)]);
  git(run.root, ['commit', '-q', '--allow-empty', '-m', 'initial']);
  return run;
}

/**
 * The delegates the built-in workflows declare, by node id: a step whose
 * `brief:` names them completes only once its summary lists them under
 * `delegated` (`delegates.test.mjs`).
 */
export const DECLARED_DELEGATES = {
  specification: ['specification-creator'],
  'research-foundation': ['research-planner', 'information-gatherer', 'research-synthesizer'],
  'high-level-design': ['solution-designer'],
};

/**
 * The delegates of a node id several built-ins share and only one declares, by
 * the frozen workflow name and then the node id: `intake` exists in four
 * built-ins, and only product design's dispatches.
 */
const WORKFLOW_DELEGATES = {
  'product-design': { intake: ['Explore'] },
};

/**
 * `patch` with `delegated` added to the summary of each node it completes that
 * declares delegates, as a session that dispatched them would send it. For a
 * test that walks a built-in workflow past such a step and is about something
 * else. `run`, when given, adds the delegates its frozen workflow declares on a
 * node id `DECLARED_DELEGATES` does not name.
 */
export function delegating(patch, run = null) {
  const nodes = patch && typeof patch.nodes === 'object' ? patch.nodes : {};
  const summaries = { ...(patch.node_summaries ?? {}) };
  const own = run === null ? {} : WORKFLOW_DELEGATES[readState(run).workflow?.name] ?? {};
  let added = false;
  for (const [id, entry] of Object.entries(nodes)) {
    if (entry?.status !== 'completed') continue;
    const declared = Object.hasOwn(own, id) ? own[id] : Object.hasOwn(DECLARED_DELEGATES, id) ? DECLARED_DELEGATES[id] : null;
    if (declared === null) continue;
    summaries[id] = { ...(summaries[id] ?? {}), delegated: declared };
    added = true;
  }
  return added ? { ...patch, node_summaries: summaries } : patch;
}

/** Write a patch through `write-state` and fail loudly if it was refused. */
export function write(run, patch) {
  const result = verb(['write-state', `--state=${run.state}`], patch);
  if (result.code !== 0) throw new Error(`write-state exited ${result.code}: ${result.stderr}`);
  return result;
}

/**
 * The nodes a write completing `ids` has to find ended first: every node still
 * on the run's path that one of `ids` needs, directly or behind another unended
 * need, in frozen order — the engine's own judgement (`unmetNeeds`), read from
 * the state as it stands. A need off the path is not listed: the writer records
 * it skipped itself when the completion lands.
 */
export function prerequisites(run, ids) {
  const doc = parse(fs.readFileSync(run.state, 'utf8'));
  return unmetNeeds({ doc, runDir: run.dir, ids }).toRun;
}

/**
 * Walk the run up to `ids`, for a test about those nodes and not the steps
 * ahead of them: the nodes `prerequisites` names, less `except`, are written
 * completed in one write (their declared delegates listed, as `delegating`
 * adds them). The writer refuses a node completed past a need that never
 * ended, so a test that completes a node out of order walks its path first.
 * Returns the nodes written, [] when there were none and nothing was written.
 */
export function walkTo(run, ids, { except = [] } = {}) {
  const ahead = prerequisites(run, ids).filter(id => !except.includes(id));
  if (ahead.length) write(run, delegating({ nodes: Object.fromEntries(ahead.map(id => [id, { status: 'completed' }])) }, run));
  return ahead;
}

/**
 * Write `patch` the way a run reaches it: `walkTo` the nodes the patch
 * completes, less those the patch records itself, then the patch.
 */
export function reach(run, patch) {
  const nodes = patch && typeof patch.nodes === 'object' && patch.nodes !== null ? patch.nodes : {};
  const completing = Object.keys(nodes).filter(id => nodes[id]?.status === 'completed');
  if (completing.length) walkTo(run, completing, { except: Object.keys(nodes) });
  return write(run, patch);
}

/**
 * Freeze a definition into a run: `resolve`, then the one `write-state` that
 * installs the task, the `workflow:` block with every node pending, and the
 * run's inputs — the engine's Step 4. `overlays` and `profile` are passed to
 * `resolve` and recorded as the freeze records them. Returns the resolved graph.
 */
export function freeze(run, options = {}) {
  const second = path.basename(options.definition ?? '') === 'second-check.yml';
  const { patch, graph } = freezePatch(second ? { ...options, inputs: { ...options.inputs, run: checkedRun(run.root) } } : options);
  write(run, patch);
  if (second) {
    // What its check would have recorded, without which its step does not close.
    const record = { run: patch.orchestrator.options.inputs.run, commit: null, uncommitted: [], uncommitted_count: 0, compared: 'unknown', read_from: 'named', not_checked: { earlier: 0, choices: 0 }, points: [] };
    fs.appendFileSync(run.state, `node_summaries:\n  verification: ${JSON.stringify({ second_check: record })}\n`);
  }
  return graph;
}

/**
 * A finished run for a second check to check, in the scratch project at
 * `root`: one commit, one changed file and a state that says it was verified.
 * For a test that walks every built-in; `second-check.test.mjs` builds its own.
 */
function checkedRun(root) {
  const run = '.maister/tasks/development/2026-01-01-checked';
  const state = path.join(root, run, 'orchestrator-state.yml');
  if (fs.existsSync(state)) return run;
  if (!fs.existsSync(path.join(root, '.git'))) git(root, ['-c', 'init.defaultBranch=main', 'init', '-q']);
  // A fixed date, so two scratch projects hold the same commit.
  const at = '2026-01-01T00:00:00Z';
  git(root, ['commit', '-q', '--allow-empty', '-m', 'initial'], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
  fs.writeFileSync(path.join(root, 'changed.txt'), 'changed\n');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, [
    'task:', '  title: "Checked run"', '  status: completed', `  base_commit: {sha: "${git(root, ['rev-parse', 'HEAD']).trim()}", dirty: []}`,
    'workflow:', '  name: development', '  nodes:', '    verification: {kind: skill, status: completed}',
    'verification_context:', '  node: verification', '  last_status: passed', '',
  ].join('\n'));
  return run;
}

/**
 * The freeze patch `freeze` sends, and the graph it was built from, without
 * sending it: a test that needs one field of a proven freeze altered, or a
 * block beside it, builds it here and sends it itself.
 */
export function freezePatch({ definition = SAMPLE, overlays = [], profile = null, task = {}, orchestrator = {}, inputs = null } = {}) {
  const args = ['resolve', `--definition=${definition}`, ...overlays.map(overlay => `--overlay=${overlay}`)];
  if (profile !== null) args.push(`--profile=${profile}`);
  const resolved = verb(args);
  if (resolved.code !== 0) throw new Error(`resolve exited ${resolved.code}: ${resolved.stdout}${resolved.stderr}`);
  const graph = JSON.parse(resolved.stdout);
  const nodes = {};
  for (const node of graph.nodes) nodes[node.id] = { kind: kindOf(node) };
  const patch = {
    task: { title: 'Sample run', status: 'in_progress', ...task },
    workflow: {
      source: definition,
      overlays: graph.overlays,
      profile: graph.profile,
      graph_hash: graph.graph_hash,
      grammar_version: 1,
      name: graph.name,
      nodes,
    },
    // The inputs join any options the caller sent, so a run frozen with both
    // keeps its `html_output` beside them.
    orchestrator: { ...orchestrator, ...(inputs ? { options: { ...orchestrator.options, inputs } } : {}) },
  };
  return { patch, graph };
}

/** A node's recorded kind: `gate` for a gate, else the scheme its `uses` names. */
function kindOf(node) {
  return node.type === 'gate' ? 'gate' : node.uses.slice(0, node.uses.indexOf(':'));
}

/**
 * The run's state as the engine's shared reader sees it, as plain objects: the
 * reader builds null-prototype maps, which `deepEqual` tells apart from a literal.
 */
export function readState(run) {
  return JSON.parse(JSON.stringify(parse(fs.readFileSync(run.state, 'utf8'))));
}

/**
 * Take the delegation record out of a frozen run's state by hand, writing
 * nothing else: every freeze records one, so a test that reads a run without
 * one builds it here.
 */
export function withoutDelegation(run) {
  const text = fs.readFileSync(run.state, 'utf8');
  fs.writeFileSync(run.state, text.replace(/(, )?delegation: \{[^}]*\}(, )?/, (_match, before, after) => (before && after ? ', ' : '')));
}

/**
 * Give the run the phase-summary mirror a run from 3.0.0-beta.28 or earlier
 * carries: `  phase_summaries:` and `lines`, each written as it is, directly
 * under the run's context-block header. The writer no longer writes the
 * mirror, so a test that proves it is ignored or preserved makes it by hand,
 * after a `context` write has installed the block. Returns the inserted text.
 */
export function legacyMirror(run, lines) {
  const text = fs.readFileSync(run.state, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const rows = text.split(/\r?\n/);
  const header = rows.findIndex(row => {
    const match = row.match(/^([a-z][a-z0-9_]*):\s*$/);
    return match !== null && isContextBlock(match[1]);
  });
  if (header === -1) throw new Error(`legacyMirror: ${run.state} has no context block; write context first`);
  const mirror = ['  phase_summaries:', ...lines];
  rows.splice(header + 1, 0, ...mirror);
  fs.writeFileSync(run.state, rows.join(eol));
  return mirror.join(eol);
}

/** The dashboard projection beside the state, parsed; null when there is none. */
export function readDashboard(run) {
  const file = path.join(run.dir, 'dashboard-data.js');
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  const prefix = 'window.MAISTER_DATA = ';
  if (!text.startsWith(prefix) || !text.endsWith(';\n')) throw new Error(`unexpected dashboard-data.js framing: ${text.slice(0, 40)}`);
  return JSON.parse(text.slice(prefix.length, -2));
}

/**
 * Text with a scratch root replaced by `mark` in every spelling a verb prints
 * it in: as a `file://` URL, escaped inside a JSON string, as it is, and as a
 * command names it. On POSIX the last three are one spelling; on Windows a JSON
 * string doubles each `\`, and a URL and a command turn them into `/`.
 */
export function maskRoot(text, root, mark = '<root>') {
  return text
    .replaceAll(pathToFileURL(root).href, `file://${mark}`)
    .replaceAll(JSON.stringify(root).slice(1, -1), mark)
    .replaceAll(slashPath(root), mark)
    .replaceAll(root, mark);
}

/** The last non-empty line of a verb's stdout — where a closing marker must sit. */
export function lastLine(text) {
  const lines = text.split('\n').filter(line => line !== '');
  return lines[lines.length - 1];
}

/**
 * A brief's stdout without its `rules:` pointer: the verbs that print one end
 * on a blank line and `rules: <file> § <heading>`, appended after the
 * renderer returns, so a check on the brief itself — its bytes or its budget —
 * reads what the renderer wrote. A stdout without the pointer is returned as is.
 */
export function briefOf(stdout) {
  const match = stdout.match(/\n\nrules: [^\n]*\n$/);
  return match ? stdout.slice(0, match.index + 1) : stdout;
}

/**
 * The no-script assertion every test that draws a page calls: with every
 * script element removed the page holds each of `content`, is light, has no
 * bar, and names no outside file but its pictures — no stylesheet or script
 * by address, no frame, no link but an in-page anchor, and a picture only by a
 * relative path.
 */
export function assertPlainPage(html, content = [], where = 'the page') {
  const plain = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  assert.doesNotMatch(plain, /<script\b/i, `${where}: a script element is left`);
  for (const text of content) assert.ok(plain.includes(text), `${where}: holds ${JSON.stringify(text)} with no script`);
  assert.doesNotMatch(plain, /<link\b|<iframe\b|<object\b|<embed\b|@import|url\(/i, `${where}: names an outside file`);
  for (const [, href] of plain.matchAll(/\shref="([^"]*)"/g)) assert.ok(href.startsWith('#'), `${where}: a link to ${href} is not an in-page anchor`);
  for (const [tag, src] of plain.matchAll(/<(\w+)\b[^>]*\ssrc="([^"]*)"/g)) {
    assert.ok(tag.startsWith('<img'), `${where}: ${tag} loads a file`);
    assert.ok(!/^[A-Za-z][A-Za-z0-9+.-]*:|^\/\//.test(src) && !src.startsWith('/'), `${where}: the picture ${src} is not beside the page`);
  }
  assert.doesNotMatch(plain, /class="[^"]*\bfam-bar\b/, `${where}: has a bar with no script`);
  assert.match(plain, /<body class="fam"[\s>]/, `${where}: is drawn light, with no class for the dark side`);
  assert.doesNotMatch(plain, /prefers-color-scheme/, `${where}: its stylesheet follows the system's side by itself`);
}
