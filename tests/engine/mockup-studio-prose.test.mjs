import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';
import { DEGRADED_REASONS } from '../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs';

// The mockup studio's prose promises that no lint sees: the turn never asks
// and carries no gate rule, the retired discovery routine and companion keys
// are gone from everything the plugin ships, and the ASCII agent writes one
// file it is given, never INDEX rows or the old `ascii/` folder.

const PLUGIN = path.join(ROOT, 'plugins/maister');
const SKILL = path.join(PLUGIN, 'skills/mockup-studio/SKILL.md');
const AGENT = path.join(PLUGIN, 'agents/ascii-mockup-generator.md');

/** A file's text with Windows line endings read as line feeds, as a checkout without an LF rule for it may carry them. */
const lf = text => text.replace(/\r\n/g, '\n');

/** A sentence the Makefile holds as `NAME = …`, with make's `$$` read back as `$`. */
function makeSentence(name) {
  const makefile = lf(fs.readFileSync(path.join(ROOT, 'Makefile'), 'utf8'));
  const line = makefile.split('\n').find(each => each.startsWith(`${name} = `));
  assert.ok(line, `the Makefile defines ${name}`);
  return line.slice(name.length + 3).replaceAll('$$', '$');
}

/** The gate-rule sentence and its tail, as the Makefile's gate-rule lint counts them. */
function gateRule() {
  const makefile = fs.readFileSync(path.join(ROOT, 'Makefile'), 'utf8');
  const pick = key => {
    const match = new RegExp(`${key}='([^']+)'`).exec(makefile);
    assert.ok(match, `the gate-rule lint defines ${key}`);
    return match[1];
  };
  return { full: pick('full'), tail: pick('tail') };
}

/** Every file under a directory, recursively. */
function filesUnder(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

test('the mockup-studio skill asks nothing and carries no gate rule', () => {
  const text = fs.readFileSync(SKILL, 'utf8');
  const { full, tail } = gateRule();
  assert.ok(!text.includes('AskUserQuestion'), 'SKILL.md names no question tool');
  assert.ok(!text.includes(full), 'SKILL.md carries no gate-rule sentence');
  assert.ok(!text.includes(tail), 'SKILL.md carries no gate-rule tail');
  assert.ok(!text.includes('orchestrator.driver.kind'), 'SKILL.md reads no driver kind');
  assert.match(text, /^name: maister:mockup-studio$/m, 'the frontmatter name stays');
});

test('nothing the plugin ships names the retired discovery routine or companion keys', () => {
  const retired = ['design-resource-discovery', 'visual_companion', 'refinement_iterations.prototypes'];
  const found = [];
  for (const file of filesUnder(PLUGIN)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const name of retired) {
      if (text.includes(name)) found.push(`${path.relative(ROOT, file)}: ${name}`);
    }
  }
  assert.deepEqual(found, []);
  assert.ok(!fs.existsSync(path.join(PLUGIN, 'skills/mockup-studio/references/design-resource-discovery.md')));
});

test('the ASCII agent keeps its sentences and writes only its Output Target', () => {
  const text = fs.readFileSync(AGENT, 'utf8');
  for (const name of ['CONTAINMENT', 'SCRATCH', 'SEARCH']) {
    assert.ok(text.includes(makeSentence(name)), `the agent carries the ${name.toLowerCase()} sentence`);
  }
  assert.ok(text.includes('Output Target'), 'the agent names its Output Target');
  assert.ok(!text.includes('analysis/design-context/ascii/'), 'the agent writes no ascii/ folder');
  const frontmatter = text.split('---')[1];
  assert.ok(!/^tools:/m.test(frontmatter), 'the agent declares no tools');
  assert.ok(!/^model: inherit/m.test(frontmatter), 'the agent names no inherited model');
});

test('a turn on a mockup-studio record folder is a recorded run; only other workflows\' folders run inline', () => {
  const text = fs.readFileSync(SKILL, 'utf8');
  const rows = text.split('\n').filter(line => line.startsWith('| `--turn "<note>" --task=<dir>`'));
  assert.equal(rows.length, 2, 'the --task entry is split by the folder it names');
  const recorded = rows.find(row => row.includes('.maister/tasks/mockup-studio/'));
  assert.ok(recorded, 'one row names the mockup-studio record folders');
  assert.match(recorded, /hands off to the workflow engine/);
  assert.match(recorded, /`task_path` set to `<dir>`/);
  assert.match(recorded, /`latest` in `<dir>\/<output_subdir>\/versions\/index\.json`/);
  const inline = rows.find(row => row !== recorded);
  assert.match(inline, /any other workflow's task directory/);
  assert.match(inline, /An inline turn/);
  assert.match(text, /\*\*One record folder per turn\.\*\*/);

  // The hand-off is met before the steps: the entry table sends a typed call there first, the
  // run's step names its record at begin, and begin's refusal is the sign of a turn started directly.
  const folded = text.replace(/\s+/g, ' ');
  const entry = text.split('\n').find(line => line.startsWith('| Flags or bare text, typed by a person |'));
  assert.match(entry, /\*Terminal entries\* below, read before any step of \*The turn\*: most typed turns hand off to the workflow engine there and run no step in this session/);
  assert.ok(text.indexOf(entry) < text.indexOf('## The turn'), 'the entry table comes before the steps');
  const begin = folded.slice(folded.indexOf('3. **Begin.**'), folded.indexOf('4. **Draw the screens**'));
  assert.match(begin, /`--existing=<names>` as in step 2 and `--record=<record>` when `record` is set/);
  assert.match(begin, /\*\*`turn-unrecorded` is the sign of a turn started the wrong way\*\*: the folder is a `mockup-studio` record folder and no run records this turn\. Nothing was written, so there is nothing to undo: a typed turn goes to the workflow engine as its row of \*Terminal entries\* says, and no step here is run in its place\./);
  const contract = fs.readFileSync(path.join(PLUGIN, 'skills/mockup-studio/references/turn-contract.md'), 'utf8');
  const row = contract.split('\n').find(line => line.startsWith('| `turn-unrecorded` | `begin` |'));
  assert.ok(row, 'the refusal has its row');
  assert.match(row, /Nothing was written, and no version was allocated\. A typed turn goes to the workflow engine, which starts a run with that folder as its `task_path`; a run's own step passes `--record`/);

  const commands = fs.readFileSync(path.join(ROOT, 'docs/commands.md'), 'utf8');
  assert.ok(!commands.includes('| `--task=<dir>` | Run the turn inline on `<dir>/<subdir>/`, writing no run record |'),
    'the command docs no longer say every --task turn is inline');
  assert.match(commands, /On a mockup studio folder \(under `\.maister\/tasks\/mockup-studio\/`\) the turn is a new recorded run/);
});

test('a missing grounding pack is always built; grounding-unavailable needs a failed build', () => {
  const text = fs.readFileSync(SKILL, 'utf8');
  assert.match(text, /Every entry builds it — node mode, an inline call, a terminal turn —/);
  assert.match(text, /a project with little or no UI yet, a sketch, a small scope or a\s+throwaway comparison is no reason to skip the build/);
  assert.match(text, /\| `grounding-unavailable` \| no usable pack, and building one was tried and failed \|/);
  assert.match(text, /A turn that did not try to build a missing pack never records\s+`grounding-unavailable`/);
  const quick = fs.readFileSync(path.join(PLUGIN, 'skills/quick-design/SKILL.md'), 'utf8');
  assert.match(quick, /the turn builds one and uses it, however small the sketch and\s+however little UI the project has/);
  assert.match(quick, /`grounding-unavailable` is only for a build that was tried and\s+failed/);
});

test('the skill names the written scope format, its guarded config read and its skipped grounding', () => {
  const text = fs.readFileSync(SKILL, 'utf8');
  assert.match(text, /`html`, `ascii` or `scope`/, 'the format input names scope');
  assert.match(text, /`mockup_format` takes html or ascii; `<value>` was\s+read as html/);
  assert.match(text, /the written scope used no\s+grounding pack/);
  assert.match(text, /`against_scope`/);
  assert.ok(!text.includes('AskUserQuestion'), 'still names no question tool');
});

test('the turn contract refuses a written scope by its own rows and keeps the grammar to itself', () => {
  const text = fs.readFileSync(path.join(PLUGIN, 'skills/mockup-studio/references/turn-contract.md'), 'utf8');
  assert.match(text, /^\| `scope-marks-invalid` \| `finish` \|/m);
  assert.match(text, /^\| `scope-empty` \| `finish` \|/m);
  const row = text.split('\n').find(line => line.startsWith('| `index-malformed`'));
  assert.ok(row.trimEnd().endsWith('A carried html page must keep the frame `finish` drew it in |'), 'the index-malformed row ends on the page form');
  assert.match(text, /^## The written scope/m, 'the grammar section lives here');
  const skill = fs.readFileSync(SKILL, 'utf8');
  assert.ok(!skill.includes('Stripping rule'), 'SKILL.md does not restate the grammar');
});

test('the three targets for a folder with no shell, and the shell', () => {
  const text = fs.readFileSync(path.join(PLUGIN, 'skills/mockup-studio/references/visual-companion.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(text, /versions\/<latest>\/ascii-mockups\.md/);
  assert.match(text, /versions\/<latest>\/scope\.md` when it has no `index\.html`/);
  assert.match(text, /and otherwise to `versions\/<latest>\/index\.html`/);
  assert.match(text, /When the folder holds an `index\.html`, the local server answers its own address with that file, the shell/);
  assert.match(text, /Only a folder with no shell is redirected by the latest version's format/);
});

test('a close names the grounding pack uncommitted only after git status lists a path under it', () => {
  const read = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');
  const check = /only when `git status --porcelain -- <grounding>`/;
  assert.match(read('skills/mockup-studio/SKILL.md'), check);
  assert.match(read('skills/mockup-studio/SKILL.md'), /never repeated without that check/);
  assert.match(read('skills/workflow-engine/workflows/mockup-studio.md'), check);
  assert.match(read('skills/mockup-studio/references/grounding-pack.md'), /only while `git status --porcelain -- <grounding>` still lists a path under the pack/);
});

// A mockup of a screen the product already has starts from that screen: the
// turn draws on a stale page as it is and names it, adds a missing reference,
// draws from the reference and compares against it. Each rule is written once.

test('a turn that changes an existing screen draws on its stale page as it is, starts from its reference and compares against it', () => {
  const read = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');
  const skill = read('skills/mockup-studio/SKILL.md');
  assert.match(skill, /with `--existing=<names>`, the existing screens the turn changes, comma-separated, when step 1 found any/);
  assert.match(skill, /- `stale`: use it as it is and record it stale\. A turn never refreshes the pack/);
  assert.ok(skill.includes('"Drew on stale reference pages: <their titles>; run /maister:mockup-studio --ground to check and refresh them."'), 'the note names the stale pages the turn drew on');
  assert.ok(skill.includes('"<n> other reference pages are stale too."'), 'and counts the rest');
  assert.ok(skill.includes('"The grounding pack is stale (<reasons>); run /maister:mockup-studio --ground to check and refresh it."'), 'a turn that drew on no stale page names the reasons');
  assert.match(skill, /A `source-changed` refusal means a source of that page is already recorded and has changed since the seal: delete the page written for the screen and the pack's `\.reference\.json`, draw the screen from its source files as `reference-missing`/);
  assert.doesNotMatch(skill, /existing\.stale` true|Only the case above draws a recorded page again|never refreshes in its own place/, 'the refresh row is gone');
  assert.ok(!skill.includes('A turn never rebuilds an existing pack'), 'the old rule is gone');
  assert.match(skill, /\*\*Every existing screen the turn changes gets a reference before it is drawn\.\*\*/);
  assert.match(skill, /A missing page is never a reason to draw a screen from its name alone/);
  assert.match(skill, /\*\*A screen that changes an existing screen starts from that screen\.\*\*/);
  assert.match(skill, /with only the change the note or the option asks for: the same frame, the same sections in the same order, the same copy and states, and nothing else added, moved or left out/);
  assert.match(skill, /take a screenshot of each and compare the frame, the sections and their order\./);
  assert.match(skill, /Whatever the real screen has that the sketch lacks, other than what the change itself removes, is put back before `finish`/);
  assert.match(skill, /\*\*A screen built from a reference is compared with it whether or not a browser looked\.\*\*/);
  assert.match(skill, /\| `reference-missing` \| a screen changes an existing screen and was drawn without a current reference of it/);
  for (const code of DEGRADED_REASONS) assert.ok(skill.includes(`| \`${code}\` |`), `the degradation table has a row for ${code}`);
  assert.ok(!skill.includes('AskUserQuestion'), 'a turn still asks nothing: a screen with no reference is recorded, never asked about');

  const pack = read('skills/mockup-studio/references/grounding-pack.md');
  assert.match(pack, /It never refreshes an existing pack: a stale pack is used as it is, and the turn's notes name the stale pages it drew on/);
  assert.match(pack, /\*\*Only `--ground` refreshes\.\*\* A mockup turn never draws a recorded page again/);
  assert.match(pack, /the `shell`, `theme`, `tokens` and `lockfile` sources back every screen/);
  assert.match(pack, /A changed string catalogue alone, or a source only other screens' references list, is stale for none of them/);
  assert.match(pack, /No recorded hash is taken again, so adding never makes a stale pack read fresh/);
  assert.match(pack, /A session that cannot dispatch an agent does not draw a recorded page again in its own place/);

  const contract = read('skills/mockup-studio/references/turn-contract.md');
  for (const code of ['reference-file-missing', 'reference-file-malformed', 'pack-unsealed', 'source-changed']) {
    assert.match(contract, new RegExp(`\\| \`${code}\` \\| \`ground-add\`( \\||, )`), `the refusal table has ${code}`);
  }
  for (const code of ['check-file-missing', 'check-answers-malformed', 'diff-outdated']) {
    assert.match(contract, new RegExp(`\\| \`${code}\` \\| \`ground-reseal\` \\|`), `the refusal table has ${code}`);
  }
  assert.match(contract, /\| `pack-unsealed` \| `ground-add`, `ground-diff` \|/);
  assert.match(contract, /`base_stale` `true` on a changed screen whose reference was stale when it was drawn/);
  assert.match(read('agents/ascii-mockup-generator.md'), /\*\*A screen that changes an existing screen starts from that screen\.\*\* Read its reference page from References/);
  assert.match(read('agents/grounding-pack-builder.md'), /A recorded page keeps its slug and a new one gets a slug made from its name/);
});

// The `existing` a caller passes is a minimum. A caller names one screen per
// decision area, so an option that also reaches a second screen is the turn's
// to find, and that screen is a page of its own with its own reference. The
// rule is written in the skill; the workflow's three passes point at it, and
// `finish` warns of a page named as a reference that records none.

test('the existing list a caller passes is a minimum, and an existing screen an option also changes is a page of its own', () => {
  const read = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');
  const skill = read('skills/mockup-studio/SKILL.md');
  assert.ok(!skill.includes('the `existing` input, or, without it,'), 'a passed list no longer switches the turn\'s own reading off');
  assert.match(skill, /the `existing` input, and with it each screen the product already has that the note, the brief and the context say a page of this turn changes or draws, even in part\. \*\*The input is a minimum, never the whole list\*\*/);
  assert.match(skill, /\| `existing` \|[^|]*A minimum, never the whole list: the turn adds every other existing screen its pages draw \(step 1\) \|/);
  assert.match(skill, /\*\*A page shows one screen, and a page that draws an existing screen records it\.\*\* A page that draws a screen the product has, even in part, records that screen's `existing` and `base`/);
  assert.match(skill, /an existing screen an option also changes is a page of its own, under the option's slug followed by the screen's, drawn from its reference as above: never a fragment of it under another screen's page/);
  assert.match(skill, /`existing-missing`: each screen it names is titled or named as a reference of the pack and records no `existing`, so it gets its `existing` and that reference as its `base`/);

  const design = read('skills/workflow-engine/workflows/product-design.md');
  assert.match(design, /The list is a minimum, as the studio's step 1 says: an option whose text also changes another screen the product has gets that screen passed too/);
  assert.match(design, /and any other screen the product has that the approach changes: a minimum, as in `sketches`/);
  assert.match(design, /That list is a minimum too: a final screen that changes a screen no area names, one a chosen option also reaches, is passed by the name the product shows for it/);
  assert.equal(design.split('never the whole list').length - 1, 0, 'the workflow points at the rule and does not restate it');

  const contract = read('skills/mockup-studio/references/turn-contract.md');
  assert.match(contract, /`\{code: "existing-missing", screens: \[<slug>, …\], references: \[\{screen: <slug>, reference: <reference slug>\}, …\]\}`/);
  assert.match(contract, /The match is that fold alone, never a likeness\. It records nothing and refuses nothing/);
  assert.match(read('agents/ascii-mockup-generator.md'), /An existing screen is a screen of its own in the document, whole: never a fragment of it under another screen\./);
});

// The look pass has a floor a turn of any size can keep, and its notes say what
// was opened, never more: one pair per distinct base, counts and slugs, and
// "compared" only for a screen that was.

test('the look pass keeps one pair per distinct base, and its notes say what was opened and call a screen compared only when it was', () => {
  const skill = fs.readFileSync(SKILL, 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');
  const look = skill.slice(skill.indexOf('5. **Look and fix**'), skill.indexOf('6. **Publish.**'));
  assert.ok(look.length > 0, 'step 5 is found');
  assert.match(look, /look at the changed `versions\/vNNN\/<slug>\.html` pages, each alone: every one in a turn with a few, and in a turn with many at least those the floor below names\. Never open the gallery page/);
  assert.match(look, /\*\*The floor, whatever the turn's size, is one such pair for each distinct `base` among the changed screens\*\*; a turn with a few screens opens every pair/);
  assert.match(look, /is put back before `finish`, in every changed screen built from that base/);
  assert.ok(!look.includes('for each changed screen with a `base`'), 'the pass no longer asks for a pair per changed screen');
  assert.ok(!/look at `versions\/vNNN\/index\.html`/.test(look), 'the look never opens the gallery');
  assert.match(look, /Never the viewer's own address, which serves the shell with the previous latest/);
  assert.match(look, /"Looked at 3 of 22 changed pages \(list-star, list-pin, summary-count\); base copies opened: todos"/);
  assert.match(look, /The notes record what was opened, as counts and slugs, and what was fixed: how many of the changed pages and which, and the base copies by their slugs, "base copies opened: none" when none was/);
  assert.match(look, /A screen whose pair a browser did not open is compared the same way, after it is drawn\./);
  assert.match(look, /\*\*The notes call a screen compared only when it was\*\*: its base copy was opened beside it, or its markup was read beside the reference page after it was drawn\. Reading the reference before drawing is not a comparison\./);
  assert.match(look, /Of any other screen built from a reference the notes say, by its slug, that it was not compared, and they never say of a set of screens that it was compared with its references when only some were\./);
});

// A screen's phone version is a screen of its own that its screen names. The
// key is specified in the contract, the skill says when one is drawn, and the
// pack's record of the layout is what tells a turn the product is responsive.

test('a phone version is drawn on a request or for a responsive product, as a screen of its own from the same reference', () => {
  const read = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');
  const skill = read('skills/mockup-studio/SKILL.md');
  assert.match(skill, /\*\*A phone version is a screen of its own\.\*\* A screen the turn sends gets one when the request asks for a phone, mobile or responsive layout \(the note, the brief or the context\), or when the pack records the product as responsive/);
  assert.match(skill, /and the request does not ask for the desktop layout alone\. Otherwise none is drawn, and a screen carried over is never given one/);
  assert.match(skill, /The phone screen is laid out at 390 wide, with the shell as the product shows it at that width, under its own slug and a title that says what it is, and its screen names that slug in `phone`/);
  assert.match(skill, /In an HTML sketch the phone screen is `\{slug, title, from: <desktop slug>\}` and draws no markup of its own: it takes its screen's, laid out for the width by `@container` rules in `style\.css`/);
  assert.match(skill, /\*\*A phone screen of an existing screen starts from the same reference\*\* as its screen, and records the same `existing` and `base`/);
  assert.match(skill, /A phone screen is compared on its sections and their order alone/);
  assert.equal(skill.split('phone-unknown').length - 1, 0, 'the refusal is written once, in the contract');
  assert.ok(!skill.includes('AskUserQuestion'), 'a turn still asks nothing: whether to draw a phone version is read, never asked');

  const contract = read('skills/mockup-studio/references/turn-contract.md');
  assert.match(contract, /An ascii screen is `\{slug\?, title, existing\?, base\?, phone\?, annotations\?/);
  assert.match(contract, /a group entry is `\{slug, title, existing\?, base\?, phone\?, annotations\?, notes\?, description\?, behaviour\?, components\?, from\?, replace\?\}`/);
  assert.match(contract, /the phone screen of a desktop screen, `\{slug, title, from: <desktop slug>\}`, whose desktop screen keeps its `phone`/);
  assert.match(contract, /\*\*A screen with a phone version\*\* names it in `phone`: the slug of another screen of the same version, drawn at 390 wide/);
  assert.match(contract, /it carries no key that says so: a phone screen is one another screen names\. A screen with no `phone` has no phone design/);
  assert.match(contract, /a carried screen keeps its `phone`, and loses it when the turn drops the screen it names/);
  assert.match(contract, /The key is the same in an ASCII version\. A written version has no screens, so a `phone` is ignored with them, and a prototype's scenes name none/);
  assert.match(contract, /`\{slug, title, changed, restyled\?, live\?, behaviour\?, existing\?, base\?, base_stale\?, phone\?, page\?, notes\?, captures\?\}`/);
  assert.match(contract, /\| `phone-unknown` \| `finish` \| A sent screen's `phone` names the screen itself, or a slug the version does not hold/);
  assert.match(contract, /\| `slug-invalid` \| `finish` \| A slug in `screens`, `drop` or `scope`, or a screen's `phone`, is not a slug/);
  assert.match(contract, /a bare page: the screen alone inside `#mockup-container`, with no title bar, tabs, annotations or script element, and an empty `#still` element before the container/);

  const pack = read('skills/mockup-studio/references/grounding-pack.md');
  assert.match(pack, /\*\*Responsive layout\*\* — written in `tokens\.md` under a `## Responsive` heading, from the theme and shell sources: the breakpoints by name and width, and what the shell does under the narrowest one/);
  assert.match(pack, /The product is responsive when `tokens\.md` records breakpoints under its `## Responsive` heading; a pack with no such heading, or one that records a fixed layout, says it is not/);

  const agent = read('agents/ascii-mockup-generator.md');
  assert.match(agent, /\*\*A phone version is a screen of its own\.\*\* For each screen Phone versions names, draw a second screen in a frame about 40 columns wide/);
  assert.match(agent, /A screen with a phone version carries `phone`, the slug of that screen/);
});

test('the skill says where a relative areas path is read from, how the turn matches a slug and what an unreadable file writes', () => {
  const text = fs.readFileSync(SKILL, 'utf8').replace(/\s+/g, ' ');
  assert.match(text, /A relative `areas` is read from the project root; a caller's relative `decision_areas`, which is read as `areas` when `areas` is absent, from the task path/);
  assert.match(text, /match the longest area id, then the longest alternative id of that area/);
  assert.match(text, /matches no alternative is an option asked for midway/);
  assert.match(text, /`recommendation` is never copied/);
  assert.match(text, /The decision areas file `<path>` could not be read: the screens are listed ungrouped\./);
  assert.match(text, /A file that is not there\*\* writes no `areas` and no note/);
  assert.match(text, /Neither is degradation/);
});

test('the guides pass areas: the studio node and the midway draw of product design', () => {
  const guides = path.join(PLUGIN, 'skills/workflow-engine/workflows');
  const studio = fs.readFileSync(path.join(guides, 'mockup-studio.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(studio, /`with:` values, `areas` among them/);
  const design = fs.readFileSync(path.join(guides, 'product-design.md'), 'utf8');
  const midway = design.slice(design.indexOf('## `convergence`'));
  assert.match(midway.replace(/\s+/g, ' '), /and `areas` the run's `analysis\/decision-areas\.json`/);
});

test('a folder of source material: the skill says where it is read from, that it is never changed and what a missing one notes; the guide says the same of the workflow\'s input', () => {
  const skill = fs.readFileSync(SKILL, 'utf8').replace(/\s+/g, ' ');
  const row = fs.readFileSync(SKILL, 'utf8').split('\n').find(line => line.startsWith('| `context` | '));
  assert.ok(row, 'the turn inputs name `context`');
  assert.match(row, /A folder of source material for the screens; a relative path is read from the project root/);
  assert.match(row, /read as context, images and PDFs included, and never changed/);
  assert.match(row, /A folder that is not there is skipped, and the notes say "The context folder `<path>` was not found, so the turn read no source material from it\."/);
  assert.match(row, /That is not degradation and adds no degraded code/);
  // The passage every caller's own context keys go by is as it was.
  assert.match(skill, /A key naming a folder that does not exist is skipped, and a folder of source material is read, images and PDFs included, and never changed\./);

  const guide = fs.readFileSync(path.join(PLUGIN, 'skills/workflow-engine/workflows/mockup-studio.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(guide, /\*\*`context` is a folder of source material\*\*, a path read from the project root\. The turn reads it for what the screens show and say, images and PDFs included, and changes nothing in it\./);
  assert.match(guide, /A folder that does not exist is skipped, and the turn's notes say so in the skill's own sentence/);
});

// The manifest and the bare page: the contract names the keys, the skill's
// drawing step says where a notes line, a reuse hint and a link go, and the
// guides that read the folder say which file they read.

test('the contract names the manifest keys, the turn file keys and the captures path', () => {
  const contract = fs.readFileSync(path.join(PLUGIN, 'skills/mockup-studio/references/turn-contract.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(contract, /\| `areas` \| list \| no \| the decision areas, as the turn file sends them/);
  assert.match(contract, /\| `reuse` \| list of strings \| no \|/);
  assert.match(contract, /`page` is `<slug>\.html`, present when the page is bare; `notes` the screen's notes line; `captures` a list of `\{width, file\}`/);
  assert.match(contract, /the file `captures\/<slug>-<width>\.png`/);
  assert.match(contract, /\| `versions\/vNNN\/captures\/<slug>-<width>\.png` \|/);
  assert.match(contract, /\| `areas` \| no \| the decision areas the screens answer/);
  assert.match(contract, /\| `reuse` \| no \| the version's component-reuse hints/);
  assert.match(contract, /\| `note` \| string \| yes \| `""` allowed; shown above the screens \|/);
});

test('the drawing step puts a notes line on the screen, reuse hints in the turn file and plain links between screens', () => {
  const skill = fs.readFileSync(SKILL, 'utf8').replace(/\s+/g, ' ');
  const drawing = skill.slice(skill.indexOf('4. **Draw the screens**'), skill.indexOf('5. **Look and fix**'));
  assert.match(drawing, /\*\*A screen says what it shows in its `notes`\*\*, one line of plain text/);
  assert.match(drawing, /Component-reuse hints go in the turn file's `reuse`, a line each, for the version as a whole; a turn that sends no `reuse` keeps the list `begin` printed/);
  assert.match(drawing, /\*\*A clickable element that leads to another screen is a plain link\*\* to `<slug>\.html`/);
  assert.match(drawing, /it writes each as a plain link in the markup it sends; a screen it does not send is carried as it is/);
  assert.match(drawing, /uses none of the ids `still`, `mockup-container` and `mockup-content`/);
  assert.ok(!drawing.includes('annotations for component reuse'), 'annotations are no longer the place for reuse hints');
});

test('the guides that read a mockups folder name the manifest, the flat pages and the older page', () => {
  const read = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8').replace(/\s+/g, ' ');
  const design = read('skills/workflow-engine/workflows/product-design.md');
  assert.match(design, /each screen's title, notes line \(`notes`\) and behaviour lines, and the version's reuse hints \(`reuse`\)/);
  assert.match(design, /for a version drawn before those keys, the annotations in `analysis\/mockups\/\.mockups\.json`/);
  const development = read('skills/workflow-engine/workflows/development.md');
  assert.match(development, /the page of each screen its flat `\.mockups\.json` lists, with that `\.mockups\.json` and `analysis\/mockups\/ascii-mockups\.md`/);
  assert.match(development, /its `index\.html` and `viewer-data\.js` are the folder's shell, not screens/);
  const verifier = read('agents/e2e-test-verifier.md');
  assert.match(verifier, /holds the screen alone when it was drawn since pages became bare, and the screen inside the studio's old title bar/);
  assert.match(verifier, /an older page's script draws the tooltips and toggle/);
  assert.ok(!verifier.includes("each card's private frame"), 'the verifier no longer points at the gallery cards');
  const pack = read('skills/mockup-studio/references/grounding-pack.md');
  assert.match(pack, /is said in the screen's notes line or the turn's notes, with its reason/);
  const proto = read('skills/mockup-studio/references/prototype-page.md');
  assert.match(proto, /kept in `\.mockups\.json` as sent and drawn nowhere, and a scene has no notes line/);
  assert.match(proto, /each rendered as a bare page that holds its motion still at `#still`/);
});

// The pictures step: step 7 of the turn, its closing words, its command entry
// and the places that say who reads what it takes.

const flat = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');

test('step 7 plans, takes each picture at the line\'s size, checks, looks once and fixes nothing in a published version', () => {
  const skill = flat('skills/mockup-studio/SKILL.md');
  const step = skill.slice(skill.indexOf('7. **The pictures and the last look**'), skill.indexOf('8. **Stop the viewer**'));
  assert.ok(step.length > 200, 'step 7 sits between finish and stopping');
  assert.match(step, /HTML versions only, prototypes included/);
  assert.match(step, /turn\.mjs capture --plan --task-path=<task_path> --subdir=<output_subdir> --version=<vNNN>/);
  assert.match(step, /open the line's `address` alone in a window `width` wide and `window_height` high at pixel ratio 1, and write the whole page as a PNG to the line's `file`/);
  assert.match(step, /A tool that refuses `file:\/\/` addresses is given the local server's address followed by the line's `served`/);
  assert.match(step, /a tool that reports where it saved a file has that file copied to the line's `file`/);
  assert.match(step, /turn\.mjs capture --check` with the same flags, with `--no-browser-tool` only when `begin` printed a null `shell_browser` and the session has no browser tool of its own: with a shell browser tool on the machine the check refuses the switch, `capture-browser-tool-found`/);
  assert.match(step, /every one in a turn with a few, and in a turn with many at least one per distinct `base` among the changed screens/);
  assert.match(step, /Nothing is fixed here: a published version is never changed/);
  assert.match(step, /With a browser tool, take each listed picture/);
  const dropped = skill.slice(skill.indexOf('8. **Stop the viewer**'), skill.indexOf('### What a turn returns'));
  assert.match(dropped, /A server or a browser step 7 started is stopped or closed the same way/);
});

test('the closing words carry three lines in order, say the no-browser-tool sentences and stay out of every record', () => {
  const skill = flat('skills/mockup-studio/SKILL.md');
  const close = skill.slice(skill.indexOf('**The pictures lines of the closing words.**'), skill.indexOf('### What a turn returns'));
  assert.ok(close.length > 200, 'the closing words are written after step 8');
  const one = close.indexOf('"Pictures of `<version>`: `<taken>` taken, `<copied>` copied."');
  const two = close.indexOf('"No browser tool in this session: the pictures of `<n>` screens were not taken."');
  const three = close.indexOf('"Last look at the pictures: `<n>` read, nothing to fix."');
  assert.ok(one >= 0 && two > one && three > two, 'the three lines come in order');
  assert.match(close, /"Not pictured: `<slug>` \(`<reason>`\), `<slug>` \(`<reason>`\)\."/);
  assert.match(close, /when the check removed a file, "The check removed `<path>` \(`<reason>`\): a picture that fails it is not kept\."/);
  assert.match(close, /"No browser tool in this session: the picture of 1 screen was not taken\."/);
  assert.match(close, /"Last look at the pictures: `<slug>`: `<what is wrong>`\. A published version is never changed, so the next turn fixes it\."/);
  assert.match(close, /never go into `notes`, the turn result, the node's values or `turn-result\.json`/);
  assert.match(close, /The version is published either way and is not marked as degraded/);
  assert.match(close, /A refusal from the pictures step never fails the turn: the version is published, and the close carries the refusal's message in place of line 1/);
  assert.match(skill, /That path takes no pictures: it writes ASCII or a written scope/);
});

test('the capture entry has its flags, takes no other and is one entry per call', () => {
  const skill = flat('skills/mockup-studio/SKILL.md');
  const entries = skill.slice(skill.indexOf('## Terminal entries'), skill.indexOf('### Folder rules'));
  assert.match(entries, /\| `\/maister:mockup-studio --capture` \| Runs the pictures step \(step 7\) for one published HTML version, with flags `--task=<dir>`, `--subdir=<rel>`, `--version=<vNNN>` \(default: the latest\), `--screens=<slug>,<slug>` and `--retake`/);
  assert.match(entries, /The flags of `--turn` are `--format` \(`html`, `ascii` or `scope`\), `--fidelity`, `--scope`, `--against`, `--context` \(a folder of source material, the `context` input\), `--subdir` and `--task`/);
  assert.match(entries, /Each other entry takes the flags in its row and names any other flag as not taken/);
  assert.match(entries, /`--turn` \(or bare text\), `--ground`, `--capture`, `--shell` and `--view` are one entry each: a call that carries two says so in one line and runs nothing/);
  assert.match(entries, /`--task` may be left out of `--capture`, `--shell` and `--view` inside a task directory whose `<subdir>\/versions\/index\.json` exists/);
});

test('the contract holds the readers table and the guides name the pictures lines and the file:// rule', () => {
  const contract = flat('skills/mockup-studio/references/turn-contract.md');
  const table = contract.slice(contract.indexOf('## Who reads the pictures'));
  assert.match(table, /\| Reader \| Reads \| When \| Reads today \|/);
  for (const reader of ['The turn\'s last look', 'The shell\'s start view', 'Any other viewer of the folder', 'A check that sets a built screen beside its mockup', 'A before and after comparison']) {
    assert.ok(table.includes(`| ${reader} |`), `the table has the row ${reader}`);
  }
  assert.match(table, /\| The turn's last look \| The pictures it has just taken \| At the end of the turn, after publishing \| yes \|/);
  assert.match(table, /\| A before and after comparison \| A screen's picture in a version and in the version built on \| When a revise is reviewed \| not yet \|/);

  const studio = flat('skills/workflow-engine/workflows/mockup-studio.md');
  assert.match(studio, /A fault the last look saw goes in `risks` as a follow-up/);

  const tools = flat('skills/orchestrator-framework/references/browser-tools.md');
  assert.match(tools, /the pictures of a mockup version, beside the gallery/);
  assert.match(tools, /A mockup picture goes to the path the plan names/);
  assert.match(tools, /A tool that refuses `file:\/\/` addresses is given the page through the studio's local server/);
  assert.match(tools, /no pictures are taken and the version is published and says so/);
  const step = flat('skills/mockup-studio/SKILL.md');
  const seven = step.slice(step.indexOf('7. **The pictures and the last look**'), step.indexOf('8. **Stop the viewer**'));
  for (const text of [seven, studio, table]) {
    assert.ok(!/playwright|claude in chrome|\.playwright-mcp/i.test(text), 'the new prose names no browser tool, server or output folder');
  }
});

test('the studio names its browser calls in one section and its steps 5 and 7 carry the one-real-call rule', () => {
  const companion = flat('skills/mockup-studio/references/visual-companion.md');
  const section = companion.slice(companion.indexOf("## The browser calls of the studio"));
  assert.ok(companion.includes("## The browser calls of the studio"), 'the section is there');
  assert.match(section, /--config/);
  const skill = flat('skills/mockup-studio/SKILL.md');
  const five = skill.slice(skill.indexOf('5. **'), skill.indexOf('6. **'));
  const seven = skill.slice(skill.indexOf('7. **The pictures and the last look**'), skill.indexOf('8. **Stop the viewer**'));
  assert.match(five, /one real call/i, 'step 5 holds the one-real-call rule');
  assert.match(seven, /one real call/i, 'step 7 holds the one-real-call rule');
  assert.match(seven, /--browser-refused/, 'step 7 names the switch');
});

// A turn ends at its pictures check wherever it runs: the skill says so where
// the turn starts, at the publish, at the check and where the turn returns, and
// every step that draws carries one sentence in the part it reads before it
// closes. The sentences the check prints are the ones the skill names.

const PICTURES_SENTENCE = 'When the turn published an HTML version, the step closes only after the turn\'s `capture --check` has printed for that version. With every screen pictured, `summary` says nothing of the pictures. When the check counts a screen as not pictured, one `followup` risk says in plain words how many screens have no picture in the gallery and the check\'s reason, and names `/maister:mockup-studio --capture` as the way to take them. The count of pictures taken and copied never goes into `summary`, and no other reason is given for a missing picture.';

/** The **Summary.** part of a step's section in a workflow guide, whitespace folded. */
function summaryPart(guide, step) {
  const text = fs.readFileSync(path.join(PLUGIN, 'skills/workflow-engine/workflows', guide), 'utf8').replace(/\r\n/g, '\n');
  const start = text.indexOf(`\n## \`${step}\`\n`);
  assert.ok(start >= 0, `${guide} has a section for ${step}`);
  const next = text.indexOf('\n## `', start + 1);
  const section = text.slice(start, next < 0 ? undefined : next);
  const from = section.indexOf('**Summary.**');
  assert.ok(from >= 0, `${guide} § ${step} has a Summary part`);
  const end = [section.indexOf('\n**Re-run.**', from), section.indexOf('\n**Budget.**', from), section.indexOf('\n**Asks.**', from)].filter(at => at >= 0);
  return section.slice(from, end.length ? Math.min(...end) : undefined).replace(/\s+/g, ' ');
}

test('every step that draws says, where it reads before it closes, that it closes after the pictures check and keeps its counts out of the summary', () => {
  for (const [guide, step] of [
    ['product-design.md', 'sketches'],
    ['product-design.md', 'convergence'],
    ['product-design.md', 'screens'],
    ['development.md', 'ui-mockups'],
    ['mockup-studio.md', 'turn'],
  ]) {
    const part = summaryPart(guide, step);
    assert.equal(part.split(PICTURES_SENTENCE).length - 1, 1, `${guide} § ${step} carries the sentence once, word for word`);
  }
  assert.match(summaryPart('product-design.md', 'convergence'), /A midway draw is a turn like any other, and this step is the one that closes after it\./);

  const quick = flat('skills/quick-design/SKILL.md');
  assert.match(quick, /for an HTML version the pictures line its `capture --check` printed: the turn has not ended before that check, the sketches are shown only after it, and the close says nothing of the pictures unless the check counts a screen as not pictured: then it says in plain words how many have none and the check's reason, and gives no other reason/);

  // no guide of a workflow with a drawing step is left without it
  const workflows = path.join(PLUGIN, 'skills/workflow-engine/workflows');
  for (const file of fs.readdirSync(workflows).filter(name => name.endsWith('.yml'))) {
    const definition = fs.readFileSync(path.join(workflows, file), 'utf8');
    const steps = (definition.match(/uses: skill:mockup-studio/g) ?? []).length;
    if (steps === 0) continue;
    const guide = fs.readFileSync(path.join(workflows, file.replace(/\.yml$/, '.md')), 'utf8').replace(/\s+/g, ' ');
    assert.ok(guide.split(PICTURES_SENTENCE).length - 1 >= steps, `${file}: each of its ${steps} drawing steps has the sentence in its guide`);
  }
});

test('the skill says a turn ends at the pictures check: at the start of the turn, at the publish, at the check and where the turn returns', async () => {
  const skill = flat('skills/mockup-studio/SKILL.md');
  const opening = skill.slice(skill.indexOf('## The turn'), skill.indexOf('1. **Resolve**'));
  assert.match(opening, /\*\*A turn that publishes an HTML version ends at `capture --check`, not at `finish`\.\*\*/);
  assert.match(opening, /in node mode, in an inline call and in a terminal turn alike, whatever the step or the skill that called the turn does next/);
  assert.match(opening, /A caller's step closes after it, never between the two/);

  const six = skill.slice(skill.indexOf('6. **Publish.**'), skill.indexOf('7. **The pictures and the last look**'));
  assert.match(six, /^6\. \*\*Publish\.\*\* `turn\.mjs finish /);
  assert.match(six, /Publishing an HTML version, it also prints `pictures\.due`, the pictures the version declares: the turn is not over, and step 7 comes next/);
  assert.doesNotMatch(skill, /\*\*Finish\.\*\*/, 'no step is named as the end of the turn before the pictures');

  const seven = skill.slice(skill.indexOf('7. **The pictures and the last look**'), skill.indexOf('8. **Stop the viewer**'));
  assert.match(seven, /Each line is taken at its own size: a phone screen's line is 390 wide, so one window size never serves a whole plan/);
  assert.match(seven, /A `shell_browser` that `begin` printed is a browser tool here as in step 5, whatever the session's tool list shows/);
  assert.match(seven, /The number of lines is no reason to leave any: every listed picture is taken/);
  assert.match(seven, /A picture that is `missing` while a browser tool is there was not taken: take it and check once more, then go on with what the check says/);

  const close = skill.slice(skill.indexOf('**The pictures lines of the closing words.**'), skill.indexOf('### What a turn returns'));
  assert.match(close, /\*\*Lines 1 and 2 are the `close` the check printed, copied word for word\.\*\* The close gives no other count and no other reason for a missing picture/);
  assert.match(close, /may follow as a sentence of its own, never in place of the check's reason/);
  assert.match(close, /`capture-browser-tool-found` is recovered first, as step 7 says: the pictures are taken, and the check is run again without the switch/);

  const returns = skill.slice(skill.indexOf('### What a turn returns'), skill.indexOf('### Degradation'));
  assert.match(returns, /The object `finish` prints, minus `ok`, `values`, `warnings` and `pictures`/);
  assert.match(returns, /\*\*For an HTML version the turn also returns the pictures line: the `summary` that `capture --check` printed\*\*/);
  assert.match(returns, /a caller's summary leaves the counts out, says in plain words how many screens have no picture and the check's reason, and gives no other reason for a missing picture; a turn handed back without the line has not ended/);

  // the sentences the skill names for the close are the ones the check prints
  const { PICTURE_LINES, SCRIPT_VERBS } = await import(new URL('../../plugins/maister/skills/mockup-studio/scripts/lib/shapes.mjs', import.meta.url));
  const marked = line => line.replace(/<([a-z]+)>/g, '`<$1>`');
  assert.ok(close.includes(`"${marked(PICTURE_LINES.counted)}"`), 'line 1 is the counted sentence');
  assert.ok(close.includes(`"${marked(PICTURE_LINES.no_browser_tool)}"`), 'line 2 is the no-browser-tool sentence');
  assert.ok(close.includes(`"${PICTURE_LINES.no_browser_tool_one}"`), 'and its form for one screen');
  assert.ok(close.includes(`"${PICTURE_LINES.not_pictured.replace('<screens>', '`<slug>` (`<reason>`), `<slug>` (`<reason>`)')}"`), 'the not pictured sentence names each screen with its reason');
  assert.ok(close.includes(`"${PICTURE_LINES.removed.replace('<files>', '`<path>` (`<reason>`)')}"`), 'the removed sentence names the file with its reason');
  assert.ok(Object.hasOwn(SCRIPT_VERBS.capture.refusals, 'capture-browser-tool-found'), 'the refusal the skill names is one the check declares');

  const contract = flat('skills/mockup-studio/references/turn-contract.md');
  const readers = contract.slice(contract.indexOf('## Who reads the pictures'), contract.indexOf('| Reader |'));
  assert.match(readers, /with a shell browser tool on the machine it refuses, `capture-browser-tool-found`, checks nothing and removes nothing/);
  assert.match(readers, /`finish`, publishing an html version, prints `pictures: \{due\}` beside its result/);
  assert.match(readers, /the check prints `close`, the sentences of the turn's closing words, and `summary`, one counted line that names no screen, which a step's summary carries as printed/);
  assert.match(readers, /A turn that published an html version ends at the check, wherever it runs/);
});

// A turn that names no fidelity carries on at the fidelity of the version it
// builds on. The definition's `sketch` is a first turn's default, so each
// place that starts a next turn says where its fidelity comes from.

test('a turn given no fidelity carries on at the version it builds on, and every hand-off to a next turn says so', () => {
  const skill = flat('skills/mockup-studio/SKILL.md');
  assert.match(skill, /\| `fidelity` \| `sketch` or `prototype`\. Absent: the fidelity of the version the turn builds on, which `begin` prints as `against_fidelity`; `sketch` on a first turn \|/);
  assert.doesNotMatch(skill, /`sketch` \(default\)/, 'sketch is no longer the default of every turn');
  const begin = skill.slice(skill.indexOf('3. **Begin.**'), skill.indexOf('4. **'));
  assert.match(begin, /`against_fidelity` \(the fidelity `against` records, null on a first turn: \*\*a turn given no `fidelity` carries on at it\*\*, so a note on a prototype draws the next prototype, never a sketch in its place\)/);

  const recorded = skill.slice(skill.indexOf('**A recorded turn N+1**'), skill.indexOf('| `--turn "<note>"` from inside a task directory'));
  assert.match(recorded, /and `fidelity` set to `--fidelity` when given, else to the `fidelity` the manifest of that version records \(left out when there is no version yet\), since a run started with none is given the definition's `sketch`/);
  assert.match(recorded, /An inline turn on [^|]*with `fidelity` passed only when `--fidelity` is given/);
  const next = skill.slice(skill.indexOf('### Turn N+1, and the record folder'));
  assert.match(next, /Its `fidelity` is the one the new turn names, else the one that `against`'s `manifest\.json` records, which after a clickable turn is not the previous run's `values\.fidelity`: the definition's `sketch` is a first turn's default/);

  const studio = flat('skills/workflow-engine/workflows/mockup-studio.md');
  const does = studio.slice(studio.indexOf('**Does.**'), studio.indexOf('**Writes.**'));
  assert.match(does, /\*\*The `fidelity` in `with:` is passed only when the run named one\.\*\* The definition fills in `sketch` for a run started with none, so `with:` always shows a fidelity\. When the run's inputs \(`orchestrator\.options\.inputs` in the state file\) list no `fidelity`, pass the skill none/);

  const definition = fs.readFileSync(path.join(PLUGIN, 'skills/workflow-engine/workflows/mockup-studio.yml'), 'utf8');
  assert.match(definition, /fidelity: \{type: string, required: false, default: sketch\}/, 'the default the guide speaks of is the definition\'s');

  const docs = fs.readFileSync(path.join(PLUGIN, '../../docs/mockups.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(docs, /a later turn keeps the fidelity of the version it builds on: a note on a prototype gives the next prototype, and `--fidelity=sketch` goes back to static pages/);
  const commands = fs.readFileSync(path.join(PLUGIN, '../../docs/commands.md'), 'utf8');
  assert.match(commands, /Without it, a first turn is a sketch and a later turn keeps the fidelity of the version it builds on \|/);
});

// The shell's entries, the closes, the local server's stop rule and the docs.

test('the shell and view entries have their flags, their closes and one entry per call', () => {
  const skill = flat('skills/mockup-studio/SKILL.md');
  const entries = skill.slice(skill.indexOf('## Terminal entries'), skill.indexOf('### Folder rules'));
  assert.match(entries, /\| `\/maister:mockup-studio --shell` \| Runs the `shell` verb[^|]*with flags `--task=<dir>` and `--subdir=<rel>`/);
  assert.match(entries, /The close is "Wrote the shell for `<folder>`: open `<folder>\/<subdir>\/index\.html`\."/);
  assert.match(entries, /\| `\/maister:mockup-studio --view` \| Starts the local server for the folder, or reuses the one running for it[^|]*with flags `--task=<dir>`, `--subdir=<rel>` and `--stop`/);
  assert.match(entries, /"The mockups of `<folder>` are served at `<url>`\. The server ends by itself when idle; stop it with `\/maister:mockup-studio --view --stop --task=<folder>`\."/);
  assert.match(entries, /"This folder has no shell yet, so the address opens its latest version; run `\/maister:mockup-studio --shell --task=<folder>` to add it\."/);
  assert.match(entries, /"Stopped the local server for `<folder>`\." or "No local server was running for `<folder>`\."/);
  assert.match(entries, /`--view` writes nothing but the server's own pid file/);
  assert.match(entries, /A refusal from the local server \(`root-missing`, `ports-busy`, `folder-unwritable`\) or from a verb is the close, in the refusal's own words/);
  assert.match(entries, /A call with no note and no `--ground`, `--capture`, `--shell` or `--view` draws nothing/);
});

test('step 6 hands the gallery page over to the shell and step 8 stops only a server the turn started', () => {
  const skill = flat('skills/mockup-studio/SKILL.md');
  const six = skill.slice(skill.indexOf('6. **Publish.**'), skill.indexOf('7. **The pictures and the last look**'));
  assert.match(six, /writes the shell and its data, `viewer-data\.js` and `index\.html`, in the folder's root, for every format; a preview writes neither/);
  assert.match(six, /That page hands over to the shell at the version when scripts run/);
  const eight = skill.slice(skill.indexOf('8. **Stop the viewer**'), skill.indexOf('**The pictures lines of the closing words.**'));
  assert.match(eight, /The turn stops the local server only when the turn's own `start` answered `reused: false`/);
  assert.match(eight, /a server that answered `reused: true` is left running/);
  assert.match(eight, /^8\. \*\*Stop the viewer\*\* if step 5 started one/);
});

test('the no-Node close names the shell verb and a missing reference is said by the notes panel', () => {
  const skill = flat('skills/mockup-studio/SKILL.md');
  assert.match(skill, /"Node is unavailable, so the folder's shell was not refreshed and does not list `<version>`; run `\/maister:mockup-studio --shell --task=<folder>` where Node runs\."/);
  const row = skill.slice(skill.indexOf('| `reference-missing` |'), skill.indexOf('### The no-Node path'));
  assert.match(row, /the notes name it, and the notes panel of the shell says it is not from the current screen/);
  assert.ok(!/the gallery marks it/.test(skill), 'the gallery marks nothing');
});

test('the contract lists the shell, its data, the gallery as a hand-over and the shell verb with its refusal', () => {
  const contract = flat('skills/mockup-studio/references/turn-contract.md');
  assert.match(contract, /\| `index\.html` \| `finish`, `shell` \| the shell, in the mockups folder's root/);
  assert.match(contract, /\| `viewer-data\.js` \| `finish`, `shell` \| the shell's data/);
  assert.match(contract, /a hand-over to the shell at the version, over a plain list of links to its screens/);
  assert.match(contract, /## The shell verb/);
  assert.match(contract, /`turn\.mjs shell --task-path=<dir> \[--subdir=<rel>\]`/);
  assert.match(contract, /\| `shell-folder-unknown` \| `shell` \|/);
});

test('the local server guidance names who starts it, reused, the shell at its address, the interval and the idle rule', () => {
  const companion = flat('skills/mockup-studio/references/visual-companion.md');
  assert.match(companion, /A turn starts it for its look or its pictures; a person starts it with `\/maister:mockup-studio --view`/);
  assert.match(companion, /`\{ok, port, url, root, reused\}`/);
  assert.match(companion, /A turn stops the server only when its own `start` answered `reused: false`/);
  assert.match(companion, /`live\/<version>`/);
  assert.match(companion, /Every request counts as activity, the interval request included, so an open shell keeps the server running/);
  const processes = flat('skills/orchestrator-framework/references/started-processes.md');
  const section = processes.slice(processes.indexOf('## The browser and the mockup viewer'));
  assert.match(section, /A server a person started is not the turn's: `start` answers `reused: true` for it and the turn leaves it running/);
  assert.match(section, /an open shell asks at an interval and each request counts as activity/);
});

test('the docs describe the shell, its address, the entries and a folder of older versions', () => {
  const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\s+/g, ' ');
  const mockups = read('docs/mockups.md');
  assert.match(mockups, /## The shell/);
  assert.match(mockups, /#<version>\/<screen>\/phone\/notes/);
  assert.match(mockups, /stores nothing/);
  assert.match(mockups, /`viewer-data\.js`/);
  assert.match(mockups, /hands over to the shell/);
  assert.match(mockups, /`\/maister:mockup-studio --shell`/);
  assert.match(mockups, /`\/maister:mockup-studio --view`/);
  assert.match(mockups, /plugin 3\.0\.0 or earlier/);
  const commands = read('docs/commands.md');
  assert.match(commands, /\| `--shell` \|/);
  assert.match(commands, /\| `--view` \|/);
  assert.match(commands, /\| `--view --stop` \|/);
  assert.match(commands, /A call with no note and no `--ground`, `--capture`, `--shell` or `--view` draws nothing/);
});

test('the studio\'s shipped text names no issue, no paid edition or companion product and predicts no time', () => {
  const files = [...filesUnder(path.join(PLUGIN, 'skills/mockup-studio')), path.join(ROOT, 'docs/mockups.md')];
  const patterns = [
    /\b(issue|pull request|PR) ?#\d+/i,
    /\bGH-\d+/,
    /\b(pro edition|paid edition|maister-hq|maister-pro)\b/i,
    /\b(usually|typically|roughly|takes?|within|about) (about )?(\d+|a few|few) (seconds?|minutes?|hours?)\b/i,
  ];
  const found = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const pattern of patterns) {
      const match = pattern.exec(text);
      if (match) found.push(`${path.relative(ROOT, file)}: ${match[0]}`);
    }
  }
  assert.deepEqual(found, []);
});

// An html sketch is drawn as files: the skill says the order, the drawing
// reference says what each file holds, and the contract names every file,
// key and refusal.
test('an html sketch is drawn as style.css, then each group\'s files under .draw/, then .turn.json with groups', () => {
  const read = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8').replace(/\s+/g, ' ');
  const skill = read('skills/mockup-studio/SKILL.md');
  const step = skill.slice(skill.indexOf('4. **Draw the screens**'), skill.indexOf('5. **Look and fix**'));
  assert.match(step, /\*\*sketch:\*\* with the file tool, write `style\.css` first, then each group's markup and entry files under `\.draw\/`, then `vNNN\/\.turn\.json` with `groups`, as `references\/drawing\.md` says/);
  assert.match(skill, /It also makes the drawing folder `\.draw\/` in the version folder, `draw_dir`, and seeds the version stylesheet `stylesheet`/);
  assert.match(skill, /fix what looks wrong in `style\.css` or the group's files under `\.draw\/`, never in `\.turn\.json`/);
  assert.match(skill, /`stylesheet-drift`: a carried screen it names uses a rule `style\.css` added, changed or removed/);
  assert.match(skill, /\| `drawing\.md` \| Step 4, an HTML sketch \|/);

  const drawing = read('skills/mockup-studio/references/drawing.md');
  for (const heading of ['## What style.css holds', '## The order of writing']) assert.ok(drawing.includes(heading), heading);
  assert.match(drawing, /\*\*`style\.css` first\*\*, before any screen/);

  const contract = read('skills/mockup-studio/references/turn-contract.md');
  assert.match(contract, /\| `versions\/vNNN\/style\.css` \| `begin`, the model, `finish` \|/);
  assert.match(contract, /\| `versions\/vNNN\/\.draw\/` \| `begin`, the model \|/);
  assert.match(contract, /\| `groups` \| html sketch \|/);
  for (const code of ['group-missing', 'from-unknown']) assert.match(contract, new RegExp(`\\| \`${code}\` \\| \`finish\` \\|`));
  assert.match(contract, /`\{code: "draw-file-unread", files: \[".draw\/<name>", …\]\}`/);
});

// Groups are drawn in parallel by the drawing agent: the agent carries the
// three sentences and no grant of its own, the skill dispatches it in the
// foreground with dispatch-model's values, and each host keeps its own form of
// that call in one host-marked passage group.
test('the drawing agent carries the three sentences after its title, declares only name, description and color, and runs no shell', () => {
  const text = lf(fs.readFileSync(path.join(PLUGIN, 'agents/mockup-screen-drawer.md'), 'utf8'));
  const [, frontmatter, body] = text.split(/^---$/m);
  assert.deepEqual(frontmatter.trim().split('\n').map(line => line.split(':')[0]), ['name', 'description', 'color']);
  assert.match(frontmatter, /^name: mockup-screen-drawer$/m);
  assert.match(frontmatter, /^description: .*mockup-studio turn.*never chosen for a task on its own/m);
  const lines = body.trim().split('\n').filter(line => line !== '');
  assert.match(lines[0], /^# /, 'the title comes first');
  assert.deepEqual(lines.slice(1, 4), ['CONTAINMENT', 'SCRATCH', 'SEARCH'].map(makeSentence), 'the three sentences follow the title, byte-identical');
  for (const word of ['subagent_type', 'spawn_agent', 'run_in_background', '<!-- claude-code', '<!-- copilot', '<!-- codex', '<!-- agy', '<!-- opencode']) {
    assert.ok(!text.includes(word), `the agent holds no ${word}`);
  }
  const flat = text.replace(/\s+/g, ' ');
  for (const key of ['group', 'drawn', 'derived', 'css', 'status', 'problems', 'assumed']) assert.match(flat, new RegExp(`\`${key}\``), `the result names ${key}`);
  assert.match(flat, /`\.draw\/<group>\.json` last/);
  assert.match(flat, /and run no shell command/);
  assert.match(flat, /You never write `\.turn\.json`, `style\.css` or another group's files/);
});

// A pack's pages read stale whenever a source's bytes change. A turn draws on
// them as they are; only --ground checks whether the change shows, through the
// change checker, before it draws a page again.
test('the change checker carries the three sentences after its title, declares only name, description and color, and writes only its answers', () => {
  const text = lf(fs.readFileSync(path.join(PLUGIN, 'agents/grounding-change-checker.md'), 'utf8'));
  const [, frontmatter, body] = text.split(/^---$/m);
  assert.deepEqual(frontmatter.trim().split('\n').map(line => line.split(':')[0]), ['name', 'description', 'color']);
  assert.match(frontmatter, /^name: grounding-change-checker$/m);
  assert.match(frontmatter, /^description: .*--ground.*never chosen for a task on its own/m);
  const lines = body.trim().split('\n').filter(line => line !== '');
  assert.match(lines[0], /^# /, 'the title comes first');
  assert.deepEqual(lines.slice(1, 4), ['CONTAINMENT', 'SCRATCH', 'SEARCH'].map(makeSentence), 'the three sentences follow the title, byte-identical');
  const flat = text.replace(/\s+/g, ' ');
  assert.match(flat, /\*\*Write `<pack>\/\.checks\/<group>\.json`\*\*/);
  assert.match(flat, /`visible: true` whenever you are unsure/);
  assert.match(flat, /You run no script verb, dispatch no agent, and edit no page, no source and no `grounding\.json`/);
});

test('--ground checks the stale pages before it plans, and the skill dispatches the checker as it does the builder', () => {
  const skill = lf(fs.readFileSync(SKILL, 'utf8')).replace(/\s+/g, ' ');
  assert.match(skill, /dispatch the `maister:grounding-change-checker` agent with the Task tool, one per group `ground-diff` prints and at most four at once, with the model and effort `node <plugin root>\/skills\/workflow-engine\/scripts\/workflow\.mjs dispatch-model --agent=maister:grounding-change-checker --host=claude` prints/);
  assert.match(skill, /`turn\.mjs ground-reseal` takes the pages whose change does not show as current again, with no redraw; `--all` skips the check/);
  const pack = fs.readFileSync(path.join(PLUGIN, 'skills/mockup-studio/references/grounding-pack.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(pack, /1\. \*\*Check the stale pages first\.\*\* .* Run `turn\.mjs ground-diff --pack=<pack> --root=<project root>`/);
  assert.ok(pack.indexOf('**Check the stale pages first.**') < pack.indexOf('2. Take the plan:'), 'the check comes before the plan');
  assert.ok(pack.includes('"Re-sealed <pages>: their changes do not show on them."'), 'the close names the re-sealed pages');
  assert.match(pack, /\*\*A re-seal\.\*\* `ground-reseal` takes again the hashes of the pages the check answered not visible/);
  assert.match(pack, /`last_build\.resealed`/);
});

test('no shipped file says a mockup turn refreshes the pack or draws a stale page again first', () => {
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(md|yml|json)$/.test(entry.name)) files.push(full);
    }
  };
  walk(PLUGIN);
  const gone = [
    /mockup that changes (one|it|that screen|one of (those|these) screens) draws (it|its page)( again)?/i,
    /turn that changes (its|that|one of those) screens? draws (it|its page)/i,
    /refreshed for those screens before anything is drawn/i,
    /a mockup turn whose pack is stale/i,
    /refreshes (a|the) pack stale for/i,
    /after refreshing a pack stale for the turn/i,
  ];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ');
    for (const pattern of gone) assert.doesNotMatch(text, pattern, `${path.relative(ROOT, file)} says ${pattern}`);
  }
});

test('step 4 fans the groups out to drawing agents in the foreground, one host-marked passage per host, and the references and docs follow', () => {
  const raw = lf(fs.readFileSync(SKILL, 'utf8'));
  const rawStep = raw.slice(raw.indexOf('4. **Draw the screens**'), raw.indexOf('5. **Look and fix**'));
  const step = rawStep.replace(/\s+/g, ' ');
  assert.match(step, /node <plugin root>\/skills\/workflow-engine\/scripts\/workflow\.mjs dispatch-model --agent=maister:mockup-screen-drawer --host=claude/);
  assert.match(step, /at most six/);
  assert.match(step, /fewer than four/);
  assert.match(step, /No drawer is ever resumed/);
  assert.match(step, /the files already there are kept; draw the rest/);

  const open = ['<!-- claude-code -->', '<!-- /claude-code -->', '<!-- copilot', '<!-- codex', '<!-- agy', '<!-- opencode'];
  const at = open.map(marker => rawStep.indexOf(marker));
  assert.ok(at.every(index => index > 0), 'every marker is in step 4');
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'the claude-code passage, then the copilot, codex, agy and opencode twins');
  assert.ok(at[0] > rawStep.indexOf('--agent=maister:mockup-screen-drawer'), 'right after the dispatch line');
  const claude = rawStep.slice(at[0], at[1]);
  assert.match(claude, /`run_in_background: false`/);
  assert.equal(raw.split('run_in_background').length - 1, claude.split('run_in_background').length - 1, 'the background field is named only in the claude-code passage');
  for (const marker of open.slice(2)) {
    const from = rawStep.indexOf(marker);
    assert.match(rawStep.slice(from), new RegExp(`^${marker}\\n(?:(?!<!--)[^])*?\\n[ \\t]*-->\\n`), `${marker} is closed by --> on a line of its own, before the next marker`);
  }

  const skill = raw.replace(/\s+/g, ' ');
  const look = skill.slice(skill.indexOf('5. **Look and fix**'), skill.indexOf('6. **Publish.**'));
  assert.match(look, /`style-override`/);
  assert.match(look, /at least one page of each group/);

  const read = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8').replace(/\s+/g, ' ');
  const drawing = read('skills/mockup-studio/references/drawing.md');
  assert.match(drawing, /mockup-screen-drawer/);
  assert.match(drawing, /\*\*At most six groups\.\*\*/);
  assert.match(drawing, /the files already there are kept; draw the rest/);
  assert.match(read('skills/mockup-studio/references/turn-contract.md'), /`\{code: "style-override", overrides: \[\{group: <id>, selector: <key>\}, …\]\}`/);
  const docs = fs.readFileSync(path.join(ROOT, 'docs/mockups.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(docs, /mockup-screen-drawer/);
  assert.doesNotMatch(docs, /The turn's own session draws the screens, one group after another/);
});

test('a change to the shared style alone sends no screen and starts no drawer, and no drawer reads an earlier version\'s .draw/', () => {
  const skill = fs.readFileSync(SKILL, 'utf8').replace(/\s+/g, ' ');
  const drawing = fs.readFileSync(path.join(PLUGIN, 'skills/mockup-studio/references/drawing.md'), 'utf8').replace(/\s+/g, ' ');
  assert.ok(skill.includes('**A change to the shared style alone sends no screen and starts no drawer:** edit `style.css` and run `finish`; every carried screen takes the new stylesheet and is marked restyled, never changed.'));
  assert.ok(skill.includes('No drawer is ever pointed at an earlier version\'s `.draw/`, which publishing removes'));
  assert.ok(skill.includes('never settled by sending the screen'), 'stylesheet-drift is settled in style.css');
  assert.ok(drawing.includes('So a turn that changes only the shared style sends no screen and dispatches no drawer.'));
  assert.ok(drawing.includes('A drawer is never told to read or copy an earlier version\'s `.draw/`'));
});

test('an assumption is listed in the one form, whoever drew the screen, and no prompt settles a field for the drawer', () => {
  const flat = file => fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ');
  const skill = flat(SKILL);
  const drawer = flat(path.join(PLUGIN, 'agents/mockup-screen-drawer.md'));
  const ascii = flat(AGENT);
  assert.ok(skill.includes('"Assumed on `<slug>`: `<field>`, which the design does not name" — that form and no other, for a column, an action column or a setting as for a value.'));
  assert.ok(skill.includes('it never calls a field named, grounded or "not a data field", and never settles a value the design leaves open'));
  assert.ok(skill.includes('Before `finish`, this session holds each screen\'s fields and columns to the note, the design and the data model, and writes the line for any none of them names that no drawer returned.'));
  assert.ok(drawer.includes('Whether a field is named is read in those files, never in what your prompt says of it'));
  assert.ok(ascii.includes('whether a field is named is read in those sources, never in what your prompt says of it'));
  assert.match(flat(path.join(PLUGIN, 'skills/mockup-studio/references/drawing.md')), /`status`, `problems` and `assumed`, whose lines go into the turn's notes/);
});

test('a partial return is a notes line the close prints, and a derived state keeps what lies outside its regions as the base has it', () => {
  const flat = file => fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ');
  const drawing = flat(path.join(PLUGIN, 'skills/mockup-studio/references/drawing.md'));
  assert.ok(flat(SKILL).includes('A `partial` return, and a drawer\'s problem the turn must know of, is a notes line, "Drawn in part: `<group>`: `<the problem>`".'));
  assert.ok(drawing.includes('**A group that comes back `partial`**'));
  assert.ok(drawing.includes('Everything outside the replaced regions stays as the base has it'));
  assert.ok(flat(path.join(PLUGIN, 'agents/mockup-screen-drawer.md')).includes('a count, a filter label or a total that differs in that state goes inside a replaced region'));
});

test('a drawn direction, more directions, a clickable turn and a drop-only turn: the skill and the contract say each', () => {
  const skill = fs.readFileSync(SKILL, 'utf8').replace(/\s+/g, ' ');
  const contract = fs.readFileSync(path.join(PLUGIN, 'skills/mockup-studio/references/turn-contract.md'), 'utf8').replace(/\s+/g, ' ');
  // The input row and the turn file's key.
  const row = fs.readFileSync(SKILL, 'utf8').split('\n').find(line => line.startsWith('| `clickable` | '));
  assert.ok(row, 'the turn inputs name `clickable`');
  assert.match(row, /`<area id>\/<option id>`/);
  assert.match(skill, /writes `clickable` into `\.turn\.json` beside `fidelity: prototype` and `against`/);
  assert.match(skill, /A clickable version never moves the index's `latest` and refreshes no flat view/);
  // The default of the next turn skips a clickable version, in both places that state it.
  assert.match(skill, /Absent: the latest, which is never a clickable version, or none on a first turn/);
  assert.match(skill, /`against` set to the last version that is not a clickable one, which is `latest` in `versions\/index\.json`/);
  assert.match(skill, /A drawn direction is an option of the areas file's direction area drawn as several screens/);
  assert.match(skill, /its slugs `<direction id>-<screen>`/);
  assert.match(skill, /lists every direction of the file handed in/);
  assert.match(skill, /A turn that only drops screens and carries the rest publishes a version with nothing drawn/);
  // The contract's three tables.
  assert.match(contract, /\| `clickable` \| no \| the `<area id>\/<option id>` a prototype turn makes clickable/);
  assert.match(contract, /\| `clickable` \| object \| no \| `\{version, area, option\}`/);
  assert.match(contract, /`\{version, created, note, parent, changed, restyled\?, format, clickable\?\}`/);
  assert.match(contract, /a clickable version leaves `latest` where it was/);
  assert.match(contract, /`clickable` without `fidelity: prototype`, without `against`, or naming no option of `against`'s `areas`/);
  // Still asks nothing.
  assert.doesNotMatch(skill, /AskUserQuestion/);
});

test('product design: the brief and the decisions open on a title of their own, the explainer is handed the clickable page, and the drawing step never calls the directions unchanged', () => {
  const guide = flat('skills/workflow-engine/workflows/product-design.md');
  assert.match(guide, /first-level title naming the design \(`# <what is designed>: product brief`\)/);
  assert.match(guide, /first-level title naming the design \(`# <what is designed>: design decisions`\)/);
  assert.match(guide, /the page the `clickable:` line names, labelled "Clickable page"/);
  assert.match(summaryPart('product-design.md', 'sketches'), /never that the drawn directions are unchanged/);
  const writer = flat('agents/explainer-writer.md');
  assert.match(writer, /When `report_suite` lists a clickable page, the same card links it, by its relative path/);
  assert.match(writer, /a plain link, never an `a\.evidence`/);
});
