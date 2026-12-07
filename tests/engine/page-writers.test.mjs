import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../helpers.mjs';

// No agent and no guide writes or edits a document page: the engine draws
// every declared page from its markdown. Each writer that used to write one
// either says nothing of a page now, or runs `draw-pages` where it wants one
// drawn at once.

const PLUGIN = path.join(ROOT, 'plugins/maister');
/** A plugin file as text with LF line endings, whatever the checkout holds: a Windows checkout holds markdown with CRLF. */
const read = relative => fs.readFileSync(path.join(PLUGIN, relative), 'utf8').replace(/\r\n/g, '\n');

/** Each sentence shape that tells a writer to write, edit or keep a document page in step. */
const WRITES_A_PAGE = [
  /\bwrite (?:the |its |their |both )?(?:html )?companions?\b/i,
  /\bregenerate the html companion\b/i,
  /^#{2,4} .*html companion reports?\b/im,
  /\bcompanion writer:/i,
  /\bthrough the companion writer\b/i,
  /\bdata-(?:group|step)="/,
  /\bprogress markers?\b/i,
  /\bcompanion: "written"/,
  /\bwrite the html page\b/i,
  /\binsert the crumb\b/i,
  /\blink the page from the suite\b/i,
];

/** The agents and guides whose page-writing steps this change took away, and whether each now runs `draw-pages`. */
const WRITERS = [
  ['agents/html-companion-writer.md', true],
  ['agents/specification-creator.md', true],
  ['agents/implementation-planner.md', true],
  ['agents/solution-brainstormer.md', false],
  ['agents/solution-designer.md', false],
  ['agents/research-synthesizer.md', false],
  ['agents/e2e-test-verifier.md', false],
  ['agents/verification-runner.md', false],
  ['agents/explainer-writer.md', true],
  ['skills/implementation-verifier/SKILL.md', false],
  ['skills/implementation-plan-executor/SKILL.md', false],
  ['skills/init/SKILL.md', false],
  ['skills/workflow-author/SKILL.md', false],
  ['skills/workflow-engine/SKILL.md', false],
  ['skills/orchestrator-framework/SKILL.md', false],
  ['skills/workflow-engine/workflows/development.md', false],
  ['skills/workflow-engine/workflows/performance.md', false],
  ['skills/workflow-engine/workflows/migration.md', false],
  ['skills/workflow-engine/workflows/research.md', true],
  ['skills/workflow-engine/workflows/product-design.md', true],
];

const listed = (dir, keep) => fs.readdirSync(path.join(PLUGIN, dir)).filter(keep).map(name => `${dir}/${name}`);

test('no agent and no workflow guide tells a writer to write or edit a document page', () => {
  const files = [
    ...listed('agents', name => name.endsWith('.md')),
    ...listed('skills/workflow-engine/workflows', name => name.endsWith('.md')),
  ];
  for (const file of files) {
    const text = read(file);
    for (const shape of WRITES_A_PAGE) assert.doesNotMatch(text, shape, `${file} still tells a writer to write a page`);
  }
});

test('each writer of the change says nothing of writing a page, and names draw-pages where it runs it', () => {
  for (const [file, runs] of WRITERS) {
    const text = read(file);
    for (const shape of WRITES_A_PAGE) assert.doesNotMatch(text, shape, `${file} still tells a writer to write a page`);
    if (runs) assert.match(text, /workflow\.mjs draw-pages --(?:file|state)=/, `${file} runs draw-pages by its whole call`);
    else assert.doesNotMatch(text, /draw-pages --file/, `${file} runs no draw of its own yet`);
  }
});

test('no writer takes a companion result key or the html input row any longer; the explainer writer keeps its row', () => {
  for (const [file] of WRITERS.filter(([name]) => name.startsWith('agents/') && name !== 'agents/explainer-writer.md')) {
    const text = read(file);
    assert.doesNotMatch(text, /^companion: /m, `${file} returns no companion key`);
    assert.doesNotMatch(text, /^\|\s*`html`\s*\|/m, `${file} takes no html input row`);
  }
  assert.match(read('agents/explainer-writer.md'), /^\|\s*`html`\s*\|[^\n]*run-context/m);
  assert.match(read('agents/verification-runner.md'), /`html_path: null`/);
});

test('the page writer agent stays listed and draws its one page with draw-pages, returning the lines it printed', () => {
  const text = read('agents/html-companion-writer.md');
  assert.match(text, /^name: html-companion-writer$/m);
  assert.ok(text.includes('`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs draw-pages --file=<md_path>`'));
  assert.match(text, /no-page:/);
  assert.doesNotMatch(text, /html-report-style/, 'it reads no style guide');
});

test('the specification\'s two writers write the fixed shape, run draw-pages on their document, correct once and carry what remains as a warning', () => {
  const creator = read('agents/specification-creator.md');
  assert.ok(creator.includes('`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs draw-pages --file=<task_path>/implementation/spec.md`'));
  assert.match(creator, /### user-story-<id> \(<mark>\)/);
  assert.match(creator, /\*\*Action\*\*/);
  assert.match(creator, /\| Id \| Requirement \| Serves \| Settled in \|/);
  assert.match(creator, /Correct what the lines name, once, then run it again\. A line that remains goes into `warnings`/);
  assert.doesNotMatch(creator, /priority \|/i, 'no priority column');
  assert.match(creator, /A list: features not being built/);
  const guide = read('skills/workflow-engine/workflows/product-design.md');
  const section = guide.slice(guide.indexOf('## `specification`'), guide.indexOf('## `screens`'));
  assert.match(section, /draw-pages --file=<task path>\/analysis\/feature-spec\.md/);
  assert.match(section, /numbered\s+second-level section per screen or step, as `1\. <title>`/);
  assert.match(section, /labelled \*\*Serves\*\* in bold/);
  assert.match(section, /Correct what the lines name, once, and run it again; a line that remains is a warning/);
});

test('product design\'s convergence writes "The chosen direction", runs draw-pages on the document, and says where a session writes chosen', () => {
  const guide = read('skills/workflow-engine/workflows/product-design.md');
  const section = guide.slice(guide.indexOf('## `convergence`'), guide.indexOf('## `direction-approval`'));
  assert.match(section, /second-level heading named "The chosen direction"/);
  assert.match(section, /picture, when you draw one, is a fenced block there/);
  assert.match(section, /draw-pages --file=<task path>\/analysis\/design-decisions\.md/);
  assert.match(section, /Correct what the lines name, once, and run it again; a line that remains is a warning in `summary`/);
  assert.match(section, /add `chosen`, a list of the chosen options' ids/);
  assert.match(read('skills/workflow-engine/references/node-summaries.md'), /A folded answer also carries `chosen`/);
});

test('the audit step and the summary reference say to write the fix\'s requirement', () => {
  const development = read('skills/workflow-engine/workflows/development.md');
  const audit = development.slice(development.indexOf('## `spec-audit`'), development.indexOf('\n## `', development.indexOf('## `spec-audit`') + 1));
  assert.match(audit, /names it in\s+`requirement`/);
  assert.match(read('skills/workflow-engine/references/node-summaries.md'), /carries `requirement`/);
  assert.match(read('skills/workflow-engine/references/node-summaries.md'), /\{finding, change, requirement\?\}/);
});

test('the browser checks write each screenshot as a markdown picture, a mockup and implementation pair as a two-column table', () => {
  const text = read('agents/e2e-test-verifier.md');
  assert.match(text, /!\[\{what it shows\}\]\(screenshots\/\{filename\}\.png\)/);
  assert.match(text, /\| Mockup \| Implementation \|\n\|---\|---\|\n\| !\[[^\]]+\]\(screenshots\/mockups\/[\w-]+\.png\) \| !\[[^\]]+\]\(screenshots\/[\w-]+\.png\) \|/);
  assert.doesNotMatch(text, /<img\b/, 'no HTML picture is written by hand');
});

test('research draws the run\'s pages directly before the explainer writer at the foundation and the design, never at convergence', () => {
  const text = read('skills/workflow-engine/workflows/research.md');
  const section = id => {
    const start = text.indexOf(`## \`${id}\``);
    const end = text.indexOf('\n## `', start + 1);
    return text.slice(start, end === -1 ? undefined : end);
  };
  for (const id of ['research-foundation', 'high-level-design']) {
    const part = section(id);
    const draw = part.indexOf('draw-pages --state=');
    assert.ok(draw !== -1, `${id} draws the run's pages`);
    assert.ok(draw < part.indexOf('maister:explainer-writer'), `${id} draws before the explainer writer`);
  }
  assert.doesNotMatch(section('solution-convergence'), /draw-pages/);
  const brief = read('skills/workflow-engine/workflows/product-design.md');
  assert.ok(brief.indexOf('draw-pages --state=') < brief.indexOf('**Write the product explainer**'), 'the brief\'s pages are drawn before its explainer');
});

test('the planner writes the fixed shape, the last group\'s dependencies as ids, runs draw-pages on the plan, corrects once and carries what remains as a warning', () => {
  const planner = read('agents/implementation-planner.md');
  assert.ok(planner.includes('`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs draw-pages --file=<task_path>/implementation/implementation-plan.md`'));
  assert.match(planner, /Correct what the lines name, once, then run it again\. A line that remains goes into `warnings`/);
  assert.match(planner, /every group, the last included/);
  assert.doesNotMatch(planner, /\*\*Dependencies:\*\* All previous groups/, 'the test review waits for the ids of every earlier group');
  assert.match(planner, /\*\*Dependencies:\*\* \[the id of every earlier group, separated by commas/);
  for (const label of ['Dependencies', 'Files to Modify', 'Tier', 'Serves']) assert.match(planner, new RegExp(`\\*\\*${label}:\\*\\*`), label);
  assert.match(planner, /`\*\*Acceptance Criteria:\*\*` on a line of its own followed by a list/);
});

test('the explainer writer leaves the two marked places, keeps no breadcrumb, and fills the page with draw-pages before its check', () => {
  const text = read('agents/explainer-writer.md');
  assert.ok(text.includes('`<!-- family:styles --><!-- /family:styles -->`') && text.includes('`<!-- family:bar --><!-- /family:bar -->`'), 'it names both marked places');
  assert.ok(text.includes('`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs draw-pages --file=<page_path>`'));
  const workflow = text.slice(text.indexOf('## Workflow'), text.indexOf('## Building the page'));
  assert.ok(workflow.indexOf('**Fill the page.**') !== -1 && workflow.indexOf('**Fill the page.**') < workflow.indexOf('**Run the check'), 'the fill comes before the check');
  assert.doesNotMatch(text, /breadcrumb bar|Cross-Report Navigation|Standard CSS Block|<span class="here">/, 'no breadcrumb is built');
  const guide = read('skills/orchestrator-framework/references/html-report-style.md');
  assert.doesNotMatch(guide, /## Cross-Report Navigation|## Standard CSS Block|<nav class="crumbs">|prefers-color-scheme: dark/, 'the guide holds neither the breadcrumb nor its own style block');
  assert.match(guide, /## The two marked places \(required\)/);
  assert.match(guide, /## The family's tokens/);
  for (const token of ['--bg', '--surface', '--border', '--text', '--dim', '--accent', '--ok', '--warn', '--crit', '--info']) assert.ok(guide.includes(`\`${token}\``), `the guide names ${token}`);
  assert.ok(guide.includes('"A — B" becomes `a--b`'), 'the slug example stays');
});

// The user documentation: what the pages are and who draws them.

const DOCS = fs.readdirSync(path.join(ROOT, 'docs'))
  .filter(name => name.endsWith('.md') && name !== 'workflow-reference.md')
  .map(name => [`docs/${name}`, fs.readFileSync(path.join(ROOT, 'docs', name), 'utf8')]);
DOCS.push(['README.md', fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')]);

test('no page under docs and no line of the README says a step writes a document page or names the page writer', () => {
  const says = [
    /html[- ]companion[- ]writer/i,
    /\bwrites? (?:the |an? |its )?html (?:companion|page)/i,
    /\bwrite no html (?:companion )?pages?\b/i,
    /\bhtml companion (?:page|writer)s?\b/i,
    /\bwith html pages on, (?:finalization|the run) (?:also )?writes\b/i,
    /\bno page is written for it\b/i,
  ];
  for (const [name, text] of DOCS) for (const rule of says) assert.doesNotMatch(text, rule, `${name} still says a step writes a page (${rule})`);
});

test('no page under docs names a script path as something a person runs', () => {
  for (const [name, text] of DOCS) {
    assert.doesNotMatch(text, /workflow\.mjs|\bdraw-pages\b|<plugin root>|CLAUDE_PLUGIN_ROOT|node [\w$./<>-]+\.mjs/, `${name} names a script path or verb`);
  }
});

test('the user documentation says the engine draws the pages, and CLAUDE.md says what the resume check draws', () => {
  const docs = Object.fromEntries(DOCS);
  for (const name of ['docs/workflows.md', 'docs/configuration.md', 'docs/extending.md', 'docs/getting-started.md', 'docs/troubleshooting.md'])
    assert.match(docs[name], /Maister draws|the engine draws/i, `${name} says who draws the pages`);
  assert.match(docs['docs/mockups.md'], /title of the run/i);
  assert.match(docs['README.md'], /dashboard\.js\s+the dashboard's script/);
  const rule = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
  const sentence = rule.slice(rule.indexOf('Engine-only workflows'), rule.indexOf('**No bundled browser tool.**'));
  assert.doesNotMatch(sentence, /which writes nothing in the run, which every resume route/);
  assert.match(sentence, /draws (?:the pages of )?an unfinished run's pages again|draws an unfinished run's pages again/);
  assert.match(sentence, /writes nothing in a finished one/);
});
