import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE_DIR, ROOT, agyRoot, codexRoot, freeze, git, gitScratch, opencodeRoot, readState, run, scratch, variantRoot, verb } from '../helpers.mjs';

// A development run never draws the grounding pack again for its own change: at
// finalization it reads which reference pages the change left out of date and
// names them in one line. What it reads is code: `turn.mjs ground-status
// --state=<run state>` compares each recorded source as the run's base commit
// holds it with the working tree and prints `touched`. The line itself is the
// finalization node's prose, which no test can run; the tests pin what that
// prose tells the session, in the source and in each host's build.

const TURN = path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs');
const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const PACK = '.maister/docs/design-context';

const lock = version => JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/ui-kit': { version }, 'node_modules/other': { version: '9.9.9' } } });

const FILES = {
  'src/theme.css': ':root { --accent: #336; }\n',
  'src/app.mjs': 'export const a = 1;\n',
  'package-lock.json': lock('1.0.0'),
};

function put(project, file, text) {
  fs.mkdirSync(path.dirname(path.join(project.root, file)), { recursive: true });
  fs.writeFileSync(path.join(project.root, file), text);
}

/** Write the pack's files and seal it against the project as it is now. */
function seal(project) {
  const pack = path.join(project.root, PACK);
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, 'tokens.md'), '# Tokens\n');
  fs.writeFileSync(path.join(pack, '.sources.json'), JSON.stringify({
    sources: [
      { path: 'src/theme.css', kind: 'theme' },
      { path: 'package-lock.json', kind: 'lockfile', package: 'ui-kit' },
    ],
    images: [],
  }));
  const sealed = ground(project, 'ground-seal');
  assert.equal(sealed.code, 0, sealed.stdout + sealed.stderr);
}

function ground(project, verbName, extra = []) {
  const result = run(TURN, [verbName, `--pack=${path.join(project.root, PACK)}`, `--root=${project.root}`, ...extra], undefined, {}, project.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: asserted by the test
  }
  return { ...result, json };
}

const guard = project => ground(project, 'ground-status', [`--state=${project.state}`]);

/** A git project frozen as a development run, with a sealed pack when `withPack`. */
function started(t, { withPack = true, before = () => {} } = {}) {
  const project = gitScratch(t, FILES);
  if (withPack) seal(project);
  before(project);
  freeze(project);
  return project;
}

test('guard: with no pack the run sees missing, nothing touched, and nothing is written', t => {
  const project = started(t, { withPack: false });
  put(project, 'src/theme.css', ':root { --accent: #f00; }\n');
  const result = guard(project);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.json.status, 'missing');
  assert.deepEqual(result.json.touched, []);
  assert.equal(result.json.base, readState(project).task.base_commit.sha);
  assert.equal(fs.existsSync(path.join(project.root, PACK)), false);
});

test('guard: a change that leaves the recorded sources alone touches nothing', t => {
  const project = started(t);
  put(project, 'src/app.mjs', 'export const a = 2;\n');
  put(project, 'package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/ui-kit': { version: '1.0.0' }, 'node_modules/other': { version: '10.0.0' } } }));
  put(project, 'src/theme.css', ':root { --accent: #336; }\r\n');
  const result = guard(project);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.json.status, 'fresh');
  assert.deepEqual(result.json.touched, []);
});

test('guard: a pack already stale when the run started is not touched by a run that leaves it alone', t => {
  const project = started(t, {
    before: p => {
      put(p, 'src/theme.css', ':root { --accent: #0a0; }\n');
      git(p.root, ['commit', '-qam', 'theme changed before the run']);
    },
  });
  put(project, 'src/app.mjs', 'export const a = 3;\n');
  const result = guard(project);
  assert.equal(result.json.status, 'stale');
  assert.deepEqual(result.json.changed, ['src/theme.css']);
  assert.deepEqual(result.json.touched, []);
});

test('guard: a recorded source the run changed is touched, committed or not', t => {
  const project = started(t);
  put(project, 'src/theme.css', ':root { --accent: #f00; }\n');
  assert.deepEqual(guard(project).json.touched, ['src/theme.css']);
  git(project.root, ['commit', '-qam', 'a commit during the run']);
  const committed = guard(project);
  assert.deepEqual(committed.json.touched, ['src/theme.css']);
  assert.equal(committed.json.status, 'stale');
});

test('guard: the recorded package\'s version change and a deleted source are touched', t => {
  const project = started(t);
  put(project, 'package-lock.json', lock('2.0.0'));
  fs.unlinkSync(path.join(project.root, 'src/theme.css'));
  assert.deepEqual(guard(project).json.touched.sort(), ['package-lock.json', 'src/theme.css']);
});

test('guard: a base git cannot read is refused as base-unknown, and nothing is written', t => {
  const project = started(t);
  const text = fs.readFileSync(project.state, 'utf8');
  const sha = readState(project).task.base_commit.sha;
  fs.writeFileSync(project.state, text.replace(sha, 'f'.repeat(40)));
  const before = fs.readFileSync(path.join(project.root, PACK, 'grounding.json'));
  const result = guard(project);
  assert.equal(result.code, 1);
  assert.equal(result.json.code, 'base-unknown');
  assert.match(result.json.message, /Nothing was written/);
  assert.deepEqual(fs.readFileSync(path.join(project.root, PACK, 'grounding.json')), before);
});

test('guard: a run that recorded no base commit (a project outside git) touches nothing', t => {
  const project = scratch(t);
  for (const [file, text] of Object.entries(FILES)) put(project, file, text);
  seal(project);
  freeze(project);
  put(project, 'src/theme.css', ':root { --accent: #f00; }\n');
  const result = guard(project);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.json.base, null);
  assert.deepEqual(result.json.touched, []);
});

test('guard: without --state the status is today\'s shape, with no base and no touched', t => {
  const project = started(t);
  put(project, 'src/theme.css', ':root { --accent: #f00; }\n');
  const result = ground(project, 'ground-status');
  assert.equal(result.code, 0);
  assert.equal(Object.hasOwn(result.json, 'touched'), false);
  assert.equal(Object.hasOwn(result.json, 'base'), false);
});

test('a failed re-ground leaves the stale pack as it was', t => {
  const project = started(t);
  put(project, 'src/theme.css', ':root { --accent: #f00; }\n');
  const grounding = path.join(project.root, PACK, 'grounding.json');
  const before = fs.readFileSync(grounding);
  fs.writeFileSync(path.join(project.root, PACK, '.sources.json'), JSON.stringify({
    sources: [{ path: 'src/gone.css', kind: 'theme' }], images: [],
  }));
  const sealed = ground(project, 'ground-seal');
  assert.equal(sealed.code, 1);
  assert.equal(sealed.json.code, 'source-missing');
  assert.deepEqual(fs.readFileSync(grounding), before);
  const after = guard(project);
  assert.equal(after.json.status, 'stale');
  assert.deepEqual(after.json.touched, ['src/theme.css']);
});

test('guard: after a merge and a move-base, touched counts the run\'s own sources and not the merged-in ones', t => {
  const project = started(t);
  git(project.root, ['checkout', '-q', '-b', 'other']);
  put(project, 'src/theme.css', ':root { --accent: #0a0; }\n');
  git(project.root, ['commit', '-qam', 'theme changed elsewhere']);
  git(project.root, ['checkout', '-q', 'main']);
  put(project, 'src/app.mjs', 'export const a = 4;\n');
  git(project.root, ['commit', '-qam', 'the run\'s own work']);
  git(project.root, ['merge', '-q', '--no-ff', '-m', 'merge other', 'other']);
  assert.deepEqual(guard(project).json.touched, ['src/theme.css']);
  const moved = verb(['move-base', `--state=${project.state}`]);
  assert.equal(moved.code, 0, moved.stdout + moved.stderr);
  assert.match(moved.stdout, /moved: .* \(merged tip: HEAD is a merge\)/);
  assert.deepEqual(guard(project).json.touched, []);
  put(project, 'src/theme.css', ':root { --accent: #f00; }\n');
  assert.deepEqual(guard(project).json.touched, ['src/theme.css']);
});

/** The finalization step as `node-brief` prints it to the session of a frozen development run. */
function finalizationBrief(t) {
  const project = gitScratch(t, FILES);
  freeze(project, { definition: DEVELOPMENT, inputs: { task_description: 'Restyle the header' } });
  const brief = verb(['node-brief', `--state=${project.state}`, '--node=finalization']);
  assert.equal(brief.code, 0, brief.stderr);
  const text = brief.stdout.replace(/\s+/g, ' ');
  return { all: text, step: packStep(text, 'the brief') };
}

/** The finalization step about the pack, out of whitespace-collapsed prose. */
function packStep(text, where) {
  const start = text.indexOf('5. **Name the mockup references the change left out of date, and draw none.**');
  assert.ok(start >= 0, `${where} carries the step`);
  return text.slice(start, text.indexOf('6. **Set the task status to completed**', start));
}

const LINE = '"Mockup references out of date: `<pages>` (`<changed files>`). Mockups draw on them as they are until the grounding pack is checked and refreshed."';

/** Nothing in the prose rebuilds the pack, saves a copy of it or has it committed with the change. */
function drawsNothing(text, where) {
  for (const gone of [/--ground\b/, /maister:mockup-studio|skills\/mockup-studio\/SKILL\.md/, /grounding-pack-backup/, /Refreshed the grounding pack/, /grounding[- ]pack[- ]builder/]) {
    assert.doesNotMatch(text, gone, `${where} does not say ${gone}`);
  }
}

test('finalization: the step only reads, through the guard on the run\'s state', t => {
  const { step, all } = finalizationBrief(t);
  assert.match(step, /turn\.mjs ground-status --pack=<project root>\/\.maister\/docs\/design-context --root=<project root> --state=<task path>\/orchestrator-state\.yml/);
  assert.match(step, /This step only reads: the run never refreshes the pack/);
  drawsNothing(all, 'finalization');
});

test('finalization: a page this run left out of date is named in one line, and a logic-only change names none', t => {
  const { step } = finalizationBrief(t);
  assert.ok(step.includes(LINE));
  assert.match(step, /the files in `touched`, the recorded ones this run changed, that are also in `changed` or `gone`/);
  assert.match(step, /a change to logic alone puts no page out of date/);
  assert.match(step, /or "every page" when one is the app's frame or theme/);
});

test('finalization: no pack, nothing touched, no page left or a refusal says nothing and records no risk', t => {
  const { step } = finalizationBrief(t);
  assert.match(step, /no pack \(`missing`\), nothing in `touched`, no page left, or a refusal: nothing about the pack goes into the summary, the commit message or the close, and no risk is recorded/);
});

test('close: Done carries the line word for word, and Next gets no step for it', t => {
  const { all } = finalizationBrief(t);
  assert.match(all, /When step 5 recorded its "Mockup references out of date" line, \*\*Done\*\* holds that line word for word; \*\*Next\*\* gets no step for it/);
});

for (const [host, root] of [['Copilot CLI', variantRoot], ['Codex', codexRoot], ['Antigravity CLI', agyRoot], ['opencode', opencodeRoot]]) {
  test(`finalization: the ${host} build names the stale pages and draws none`, () => {
    const file = path.join(root(), 'skills/workflow-engine/workflows/development.md');
    const text = fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ');
    const step = packStep(text, `the ${host} build`);
    assert.ok(step.includes(LINE));
    drawsNothing(step, `the ${host} build`);
    assert.doesNotMatch(text, /grounding-pack-backup|Refreshed the grounding pack/);
  });
}

// Before finalization the pack is outside the change. Every delegate's prompt
// carries the run context, which names the pack when the project has one; the
// task-group implementer, whose prompt carries no run context, has the same
// rule in its own file.

/** What `prior-context --node` prints for `node` of a frozen development run, whitespace collapsed. */
function delegateContext(t, node, { withPack = true } = {}) {
  const project = gitScratch(t, FILES);
  if (withPack) seal(project);
  freeze(project, { definition: DEVELOPMENT, inputs: { task_description: 'Make the header navy' } });
  const result = verb(['prior-context', `--state=${project.state}`, `--node=${node}`]);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout.replace(/\s+/g, ' ');
}

for (const node of ['gap-analysis', 'specification', 'planning', 'verification']) {
  test(`scope: the ${node} delegate is told the pack is the studio's to draw, never edited by the change`, t => {
    const text = delegateContext(t, node);
    assert.match(text, /grounding pack \(not this change's to edit\): \S+\.maister[\\/]docs[\\/]design-context — /);
    assert.match(text, /drawn only from the sources it records, by a mockup turn that needs a page or by the studio's --ground, so a change that leaves it out of date is finished without it/);
    assert.match(text, /No gap, scope question, requirement, task group or edit names a file under it, and no step runs --ground: the change edits the product's own sources/);
    assert.match(text, /The task folder's analysis\/design-context\/ \(mockups and design intent\) is a different folder and is read as before/);
  });
}

test('scope: a project without a pack hears nothing about one', t => {
  assert.doesNotMatch(delegateContext(t, 'gap-analysis', { withPack: false }), /grounding pack/);
});

test('scope: the task-group implementer never edits the pack or runs --ground', () => {
  const file = path.join(ROOT, 'plugins/maister/agents/task-group-implementer.md');
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');
  assert.match(text, /- ❌ Edit anything under `\.maister\/docs\/design-context\/` or run `--ground`, even when a step names it — the mockup studio draws the grounding pack from the product's sources when a mockup next needs it, so change the product's own sources only and say under Notes that the step was left to the studio/);
});

// --ground draws only what changed; what it draws, it draws afresh, and the seal
// refuses a pack patched in place.

const STUDIO = path.join(ROOT, 'plugins/maister/skills/mockup-studio');
const prose = file => fs.readFileSync(path.join(STUDIO, file), 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');

test('rebuild: a full build writes every file afresh, never patching the old pack', () => {
  const pack = prose('references/grounding-pack.md');
  assert.match(pack, /A full build, a first one included, starts from an empty pack and writes every file new/);
  assert.match(pack, /`turn\.mjs ground-clear --pack=<pack>` deletes everything in the folder but `grounding\.json` — `tokens\.md`, `shell\.html`, `strings\/`, `reference\/`, a stale `\.sources\.json` — and records the build's start in the marker `<pack>\/\.build-started`/);
  assert.match(pack, /Never read the old pack, by any route — a backup copy, its git history, an earlier mockup — to diff or patch it/);
  assert.match(pack, /`ground-seal` refuses a pack sealed before that was not cleared for this build \(`pack-not-cleared`\)/);
  assert.match(pack, /one that holds a file older than the clear \(`pack-not-rebuilt`\)\. On success it removes the marker, which is therefore never committed/);
});

test('refresh: --ground draws only what changed, and callers are told to keep references current, never to rebuild the pack', () => {
  const skill = prose('SKILL.md');
  assert.match(skill, /\| `\/maister:mockup-studio --ground` \| Makes sure the grounding pack has current references: it draws again only the pages whose sources changed, adds the ones that are missing, and leaves every fresh page as it was sealed/);
  assert.match(skill, /It redraws the whole pack only with `--all`, or when the tokens or the shell changed, the frame drawn again differs from the sealed one and the person chose every page, and names the pages and agents before it starts/);
  const pack = prose('references/grounding-pack.md');
  assert.match(pack, /\*\*Make sure the pack has current references for the screens you change\.\*\*/);
  assert.match(pack, /`turn\.mjs ground-clear --plan --pack=<pack> --root=<project root>`/);
  assert.match(pack, /never more than four at once/);
  for (const text of [skill, pack]) assert.doesNotMatch(text, /rebuild the (grounding )?pack\b/i);
});

test('refresh: the one question is the --ground entry\'s, before a full rebuild only, and --yes skips it', () => {
  const skill = prose('SKILL.md');
  assert.match(skill, /The one question in this skill belongs to a person's own `--ground` command, before a full rebuild .*, never to a turn\./);
  assert.match(skill, /A workflow step or a driver that runs it passes `--yes`/);
  const pack = prose('references/grounding-pack.md');
  assert.match(pack, /\*\*Ask once, before a full rebuild only\.\*\* When the plan's `asks` is true and the call carries no `--yes`, run `turn\.mjs ground-ask`/);
  assert.match(pack, /A refresh never asks, nor does a first build/);
  assert.match(pack, /\*\*Every asking is a fresh `ground-ask`\*\*, a second one in the same session too: .* never repeat the question from an earlier print or from memory\./);
  assert.match(pack, /A workflow step or a driver that runs `--ground` has nobody to ask and passes `--yes`: the plan is then narrow, recorded in `last_build`, and never asked/);
});

test('harvest: shell is only the frame around every screen; a router or entry file gets no kind, whatever the old pack recorded', () => {
  const pack = prose('references/grounding-pack.md');
  assert.match(pack, /\*\*Shell sources\*\* — only the files that draw the frame around every screen/);
  assert.match(pack, /a router, a route table or an entry file that only picks or mounts a screen is not one: it gets no kind and is left out of `sources` and of every page's own/);
  assert.match(pack, /A file that does both is a shell source\./);
  const builder = fs.readFileSync(path.join(ROOT, 'plugins/maister/agents/grounding-pack-builder.md'), 'utf8');
  assert.match(builder, /A recorded kind is a lead, not an answer: judge each file again by \*What to harvest\*, so a router recorded as `shell` is left out\./);
});

test('harvest: a frame source is the frame alone; a component the pages use is a source of those pages, never of the frame', () => {
  const pack = prose('references/grounding-pack.md');
  assert.match(pack, /\*\*Frame sources are the frame alone\.\*\*/);
  assert.match(pack, /\*\*A component the pages use is never a frame source\*\*, however many pages use it/);
  assert.match(pack, /\*\*The frame's facts\*\* — what the frame holds, recorded beside its sources as `frame`/);
  const builder = fs.readFileSync(path.join(ROOT, 'plugins/maister/agents/grounding-pack-builder.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(builder, /\*\*A frame source is the frame alone\*\*/);
  assert.match(builder, /A component the pages use — a chip, a list box, a menu, a hook, toasts — is never a frame source, whatever the old pack recorded/);
  assert.match(builder, /\| `check` \| For `frame`: the frame is drawn to be compared with the sealed one; draw `tokens\.md` and `shell\.html` only/);
  assert.match(builder, /`frame` \(a frame's only: its facts/);
});

test('refresh: a frame change draws the frame first, and a turn never draws a recorded page', () => {
  const pack = prose('references/grounding-pack.md');
  assert.match(pack, /\*\*The frame first\.\*\* When the plan's `frame_check` is true, the frame agent is given `check`/);
  assert.match(pack, /run `turn\.mjs ground-frame --pack=<pack> --root=<project root>` and go on with the plan it prints/);
  assert.match(pack, /"The tokens or shell changed \(<the changed frame sources>\): redrawing all <pages> reference pages with <agents> drawing agents\."/);
  assert.match(pack, /A mockup turn never draws a recorded page again/);
  const skill = prose('SKILL.md');
  assert.match(skill, /A turn never refreshes the pack: a source's bytes change far more often than what a page shows, and only `--ground` checks which of its changes show before it draws a page again/);
  assert.doesNotMatch(skill, /with the same `--existing`, `--narrow` and no question|Redrawing the whole grounding pack \(<why>\)/, 'the turn\'s refresh is gone');
});

// The drawing runs in fresh agents, so nothing the session saw of the old
// pages can reach the new ones.

test('refresh: --ground dispatches the builder agents with nothing of the old pack, at most four at once', () => {
  const skill = prose('SKILL.md');
  assert.match(skill, /The drawing runs in fresh agents, at most four at once: dispatch the `maister:grounding-pack-builder` agent with the Task tool, with the model and effort `node <plugin root>\/skills\/workflow-engine\/scripts\/workflow\.mjs dispatch-model --agent=maister:grounding-pack-builder --host=claude` prints/);
  assert.match(skill, /a prompt that carries only the inputs that agent names — nothing this session saw of the old pack\. This session neither reads nor writes the pack's files itself/);
});

test('refresh: the builder agent draws its own part, never reads the old pages, and neither clears, seals nor dispatches', () => {
  const text = fs.readFileSync(path.join(ROOT, 'plugins/maister/agents/grounding-pack-builder.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');
  assert.match(text, /^--- name: grounding-pack-builder description: /);
  assert.doesNotMatch(text.slice(0, text.indexOf('# Grounding Pack Builder')), /\b(tools|model):/);
  assert.match(text, /You dispatch no agent/);
  assert.match(text, /\*\*The pack is already cleared for you\.\*\*/);
  assert.match(text, /\*\*Never read the old pages, by any route\.\*\* What this build draws again is gone; do not look for it elsewhere — not in a backup copy, not through `git show`, `git diff` or `git log -p` of the pack folder/);
  assert.match(text, /\*\*Write `<pack>\/\.sources\/<group>\.json`\*\*/);
  assert.match(text, /NEVER run `ground-clear` or `ground-seal`/);
  assert.match(text, /never commit/);
});

test('refresh: the agent that redraws a page updates that page\'s strings, and no others', () => {
  const builder = fs.readFileSync(path.join(ROOT, 'plugins/maister/agents/grounding-pack-builder.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(builder, /`strings\/` may still hold the old copy of a page you redraw: the page's copy comes from its sources/);
  assert.match(builder, /\*\*A redrawn page's strings follow it\.\*\* When the copy you drew differs from that page's entries in `strings\/`, update those entries/);
  assert.match(builder, /Read the file again just before each edit and change only those lines, never the whole file/);
  assert.doesNotMatch(builder, /`strings\/`, which are current/);
  const pack = prose('references/grounding-pack.md');
  assert.match(pack, /\*\*The strings follow a redrawn page\.\*\* .* the agent that redraws a page also updates that page's entries there, and no others/);
  assert.match(pack, /\*\*Strings in `last_build`\.\*\* `strings` is true when the build drew the strings again or updated them with a redrawn page/);
});

const MARKER = '.build-started';
function clear(project) {
  const result = run(TURN, ['ground-clear', `--pack=${path.join(project.root, PACK)}`], undefined, {}, project.root);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // no JSON: asserted by the test
  }
  return { ...result, json };
}

/** Every file under `dir`, `/`-separated, with its bytes: a tree compared byte for byte. */
function tree(dir) {
  const found = {};
  const walk = (at, prefix) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(at, entry.name), rel);
      else found[rel] = fs.readFileSync(path.join(at, entry.name)).toString('base64');
    }
  };
  walk(dir, '');
  return found;
}

/** A sealed pack with a reference page, the theme changed since, and the seal's input written again. */
function resealable(t) {
  const project = started(t);
  const pack = path.join(project.root, PACK);
  fs.mkdirSync(path.join(pack, 'reference'), { recursive: true });
  fs.writeFileSync(path.join(pack, 'reference', 'list.html'), '<p>list</p>\n');
  put(project, 'src/theme.css', ':root { --accent: #f00; }\n');
  return { project, pack };
}

function writeSources(pack) {
  fs.writeFileSync(path.join(pack, '.sources.json'), JSON.stringify({
    sources: [{ path: 'src/theme.css', kind: 'theme' }, { path: 'package-lock.json', kind: 'lockfile', package: 'ui-kit' }],
    images: [],
  }));
}

test('rebuild: a pack fresh from a clone, one file patched, is refused as pack-not-cleared, whatever its file times', t => {
  const origin = started(t);
  const pack = path.join(origin.root, PACK);
  assert.equal(clear(origin).code, 0);
  fs.writeFileSync(path.join(pack, 'tokens.md'), '# Tokens\n');
  fs.writeFileSync(path.join(pack, 'shell.html'), '<header>green</header>\n');
  writeSources(pack);
  assert.equal(ground(origin, 'ground-seal').code, 0);
  git(origin.root, ['add', '-f', '--', PACK]);
  git(origin.root, ['commit', '-q', '-m', 'pack']);
  const copy = scratch(t);
  const clone = path.join(copy.root, 'clone');
  git(copy.root, ['clone', '-q', origin.root, clone]);
  const project = { root: clone };
  const cloned = path.join(clone, PACK);
  fs.writeFileSync(path.join(cloned, 'shell.html'), '<header>navy</header>\n');
  put(project, 'src/theme.css', ':root { --accent: #1e3a5f; }\n');
  writeSources(cloned);
  const before = fs.readFileSync(path.join(cloned, 'grounding.json'));
  const result = ground(project, 'ground-seal');
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.equal(result.json.code, 'pack-not-cleared');
  assert.match(result.json.message, /was sealed before and was not cleared for this build/);
  assert.match(result.json.message, /Nothing was written and the input file is kept; run ground-clear/);
  assert.deepEqual(fs.readFileSync(path.join(cloned, 'grounding.json')), before);
  assert.equal(fs.existsSync(path.join(cloned, '.sources.json')), true);
});

test('rebuild: a re-seal with no clear is refused as pack-not-cleared, even with every file rewritten', t => {
  const { project, pack } = resealable(t);
  fs.writeFileSync(path.join(pack, 'tokens.md'), '# Tokens\n--accent: #f00\n');
  fs.writeFileSync(path.join(pack, 'reference', 'list.html'), '<p>list, red</p>\n');
  writeSources(pack);
  const before = fs.readFileSync(path.join(pack, 'grounding.json'));
  const result = ground(project, 'ground-seal');
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.equal(result.json.code, 'pack-not-cleared');
  assert.deepEqual(fs.readFileSync(path.join(pack, 'grounding.json')), before);
  assert.equal(guard(project).json.status, 'stale');
});

test('rebuild: clear, write every file and seal is fresh, and leaves no marker', t => {
  const { project, pack } = resealable(t);
  fs.writeFileSync(path.join(pack, '.sources.json'), '{"stale": true}\n');
  const cleared = clear(project);
  assert.equal(cleared.code, 0, cleared.stdout + cleared.stderr);
  assert.equal(cleared.json.ok, true);
  assert.deepEqual(fs.readdirSync(pack).sort(), [MARKER, '.gitignore', 'grounding.json']);
  fs.writeFileSync(path.join(pack, 'tokens.md'), '# Tokens\n--accent: #f00\n');
  fs.mkdirSync(path.join(pack, 'reference'));
  fs.writeFileSync(path.join(pack, 'reference', 'list.html'), '<p>list, red</p>\n');
  writeSources(pack);
  const result = ground(project, 'ground-seal');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(fs.existsSync(path.join(pack, MARKER)), false);
  assert.equal(fs.existsSync(path.join(pack, '.sources.json')), false);
  assert.equal(guard(project).json.status, 'fresh');
});

test('rebuild: a cleared pack that no longer makes an old file seals fresh', t => {
  const { project, pack } = resealable(t);
  assert.equal(clear(project).code, 0);
  fs.writeFileSync(path.join(pack, 'tokens.md'), '# Tokens\n--accent: #f00\n');
  writeSources(pack);
  const result = ground(project, 'ground-seal');
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(guard(project).json.status, 'fresh');
});

test('rebuild: a file older than the clear is refused as pack-not-rebuilt, and nothing is written', t => {
  const { project, pack } = resealable(t);
  assert.equal(clear(project).code, 0);
  fs.writeFileSync(path.join(pack, 'tokens.md'), '# Tokens\n--accent: #f00\n');
  fs.mkdirSync(path.join(pack, 'reference'));
  fs.writeFileSync(path.join(pack, 'reference', 'list.html'), '<p>list</p>\n');
  const ago = (Date.now() - 3600_000) / 1000;
  fs.utimesSync(path.join(pack, 'reference', 'list.html'), ago, ago);
  writeSources(pack);
  const before = fs.readFileSync(path.join(pack, 'grounding.json'));
  const result = ground(project, 'ground-seal');
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.equal(result.json.code, 'pack-not-rebuilt');
  assert.match(result.json.message, /reference[\\/]list\.html is older than the pack's clear/);
  assert.doesNotMatch(result.json.message, /tokens\.md/);
  assert.match(result.json.message, /Nothing was written and the input file is kept/);
  assert.deepEqual(fs.readFileSync(path.join(pack, 'grounding.json')), before);
  assert.equal(fs.existsSync(path.join(pack, MARKER)), true, 'a refusal keeps the marker for the retry');
  fs.writeFileSync(path.join(pack, 'reference', 'list.html'), '<p>list, red</p>\n');
  assert.equal(ground(project, 'ground-seal').code, 0);
  assert.equal(fs.existsSync(path.join(pack, MARKER)), false);
});

test('rebuild: a first build seals with or without a clear, and a clear makes a missing pack folder', t => {
  const plain = gitScratch(t, FILES);
  seal(plain);
  assert.equal(ground(plain, 'ground-status').json.status, 'fresh');
  const first = gitScratch(t, FILES);
  const pack = path.join(first.root, PACK);
  assert.equal(fs.existsSync(pack), false);
  const cleared = clear(first);
  assert.equal(cleared.code, 0, cleared.stdout + cleared.stderr);
  assert.equal(cleared.json.cleared, 0);
  assert.deepEqual(fs.readdirSync(pack).sort(), [MARKER, '.gitignore']);
  seal(first);
  assert.deepEqual(fs.readdirSync(pack).sort(), ['.gitignore', 'grounding.json', 'tokens.md']);
});

test('rebuild: the marker changes neither the digest nor the status, touched included', t => {
  const project = started(t);
  const pack = path.join(project.root, PACK);
  put(project, 'src/theme.css', ':root { --accent: #f00; }\n');
  const before = guard(project).json;
  fs.writeFileSync(path.join(pack, MARKER), '{"started": "2026-01-01T00:00:00Z"}\n');
  const after = guard(project).json;
  assert.deepEqual(after, before);
  assert.equal(after.status, 'stale');
  assert.deepEqual(after.touched, ['src/theme.css']);
});

test('rebuild: ground-clear refuses a folder that is not a pack and deletes nothing', t => {
  const project = gitScratch(t, FILES);
  const pack = path.join(project.root, PACK);
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, 'notes.md'), 'mine\n');
  const result = clear(project);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.equal(result.json.code, 'not-a-pack');
  assert.match(result.json.message, /Nothing was deleted/);
  assert.deepEqual(fs.readdirSync(pack), ['notes.md']);
});

test('rebuild: a failed rebuild after the clear is put back byte for byte by replacing the folder with the copy', t => {
  const { project, pack } = resealable(t);
  const snapshot = tree(pack);
  const backup = path.join(scratch(t).root, 'design-context');
  fs.cpSync(pack, backup, { recursive: true });
  assert.equal(clear(project).code, 0);
  fs.writeFileSync(path.join(pack, 'tokens.md'), '# Tokens, half written\n');
  fs.writeFileSync(path.join(pack, '.sources.json'), JSON.stringify({ sources: [{ path: 'src/gone.css', kind: 'theme' }], images: [] }));
  const failed = ground(project, 'ground-seal');
  assert.equal(failed.code, 1);
  assert.equal(failed.json.code, 'source-missing');
  fs.rmSync(pack, { recursive: true, force: true });
  fs.cpSync(backup, pack, { recursive: true });
  assert.deepEqual(tree(pack), snapshot);
  assert.equal(fs.existsSync(path.join(pack, MARKER)), false);
  assert.equal(guard(project).json.status, 'stale');
});

// The mockup turn names ground-status's flags exactly.

test('turn: the Ground step names ground-status with its exact flags and full script path', () => {
  assert.match(prose('SKILL.md'), /2\. \*\*Ground\.\*\* Run `node <plugin root>\/skills\/mockup-studio\/scripts\/turn\.mjs ground-status --pack=<project root>\/<grounding> --root=<project root>`/);
});

test('clear: the pack ignores the build marker and the seal inputs, so an abandoned build leaves nothing for git', t => {
  const project = started(t);
  const pack = path.join(project.root, PACK);
  assert.equal(clear(project).code, 0);
  writeSources(pack);
  assert.equal(fs.readFileSync(path.join(pack, '.gitignore'), 'utf8'), `${MARKER}\n.sources.json\n.sources/\n`);
  const ignored = git(project.root, ['check-ignore', '--no-index', '--', `${PACK}/${MARKER}`, `${PACK}/.sources.json`, `${PACK}/.sources/pages-1.json`]);
  assert.deepEqual(ignored.trim().split('\n'), [`${PACK}/${MARKER}`, `${PACK}/.sources.json`, `${PACK}/.sources/pages-1.json`]);
  assert.equal(ground(project, 'ground-seal').code, 0);
  assert.equal(fs.existsSync(path.join(pack, '.gitignore')), true);
});

test('clear: a project\'s own pack .gitignore is kept, only missing lines are appended, and a second clear adds nothing', t => {
  const project = started(t);
  const pack = path.join(project.root, PACK);
  fs.writeFileSync(path.join(pack, '.gitignore'), `*.bak\n${MARKER}`);
  assert.equal(clear(project).code, 0);
  const expected = `*.bak\n${MARKER}\n.sources.json\n.sources/\n`;
  assert.equal(fs.readFileSync(path.join(pack, '.gitignore'), 'utf8'), expected);
  assert.equal(clear(project).code, 0);
  assert.equal(fs.readFileSync(path.join(pack, '.gitignore'), 'utf8'), expected);
});

test('clear: a .gitignore alone does not make a folder a pack, and does not stop a first build', t => {
  const project = gitScratch(t, FILES);
  const pack = path.join(project.root, PACK);
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, '.gitignore'), '*.bak\n');
  fs.writeFileSync(path.join(pack, 'notes.md'), '# notes\n');
  const refused = clear(project);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.equal(refused.json.code, 'not-a-pack');
  assert.equal(fs.existsSync(path.join(pack, 'notes.md')), true);
  fs.rmSync(path.join(pack, 'notes.md'));
  const cleared = clear(project);
  assert.equal(cleared.code, 0, cleared.stdout + cleared.stderr);
  assert.equal(cleared.json.cleared, 0);
  assert.equal(fs.readFileSync(path.join(pack, '.gitignore'), 'utf8'), `*.bak\n${MARKER}\n.sources.json\n.sources/\n`);
});
