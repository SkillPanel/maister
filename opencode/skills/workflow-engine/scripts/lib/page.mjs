/**
 * The common document page: one markdown document drawn as one HTML page.
 *
 * `drawPage({file, markdown, run})` returns the page's text. It is pure apart
 * from reading the family's styles and script, which sit beside the
 * orchestrator framework's assets and are found from this module's own
 * location; the one caller that writes a page is `pages.mjs`.
 *
 * `file` is the document's path, of which the name gives the page's name and
 * the foot. `run` is null for a document with no run around it; otherwise it
 * holds what `pages.mjs` read from the run's record:
 *   {title, phase: {title, completed} | null, document, page, root, pages}
 * the run's title, the phase that wrote the document (its `completed` stamp
 * null while it runs), the document's and its page's paths from the run
 * directory, the relative path from the page's folder to the run directory,
 * and the set of documents of the run that have a page, from the run
 * directory.
 *
 * The page, in order: the over-label (the page's name) and the title (the
 * document's first heading); the line naming the phase that wrote it and when,
 * in UTC; the summary card (TL;DR, Key Decisions, Open Questions / Risks); the
 * count tiles; the contents, beside the text and as a closed fold above it on
 * a narrow screen; the sections as written; the foot naming the markdown.
 *
 * A page is complete with no script: light, no bar, every fold a `<details>`,
 * only in-page anchors as links. Its one `<style>` holds `family.css` whole
 * and its one `<script>` `family.js` whole; it names no other file but its
 * pictures. Nothing on it depends on when or where it was drawn: no draw time,
 * no absolute path, no machine's time zone.
 */

import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml } from '../../../mockup-studio/scripts/lib/render.mjs';
import { blocksHtml, defaultLink, defaultPicture, headingsOf, inlineHtml, readMarkdown } from './markdown.mjs';

const ASSETS = new URL('../../../orchestrator-framework/assets/', import.meta.url);

/** A page's name by its file name. */
export const PAGE_NAMES = Object.freeze({
  'spec.md': 'Specification',
  'feature-spec.md': 'Feature specification',
  'design-decisions.md': 'Design decisions',
  'implementation-plan.md': 'Implementation plan',
  'implementation-verification.md': 'Verification report',
  'e2e-verification-report.md': 'Browser check report',
  'visual-fidelity.md': 'Visual fidelity',
  'alternatives.md': 'Alternatives',
  'product-brief.md': 'Product brief',
  'research-report.md': 'Research report',
  'solution-exploration.md': 'Solution exploration',
  'high-level-design.md': 'High-level design',
  'decision-log.md': 'Decision log',
  'spec-explainer.html': 'Specification explainer',
});

/** The three summary headings, in the card's order, as a document writes them. */
export const SUMMARY_HEADINGS = Object.freeze(['TL;DR', 'Key Decisions', 'Open Questions / Risks']);

/** Whether a heading block is one of the three: it opens the summary and never titles the document. */
function isSummaryHeading(block) {
  return SUMMARY_HEADINGS.some(heading => sameHeading(block.text, heading));
}


let assets = null;

/** The family's styles and script, read once. */
function familyAssets() {
  assets ??= {
    css: fs.readFileSync(new URL('family.css', ASSETS), 'utf8').replace(/\r\n?/g, '\n'),
    js: fs.readFileSync(new URL('family.js', ASSETS), 'utf8').replace(/\r\n?/g, '\n'),
  };
  return assets;
}

/**
 * The page's name: a fixed name by file name, "Explainer" for any other
 * explainer page, else the first heading's text before a colon, else the
 * file name. A document that opens on its summary (`isSummaryHeading`) has no
 * heading that names it: it is named by its file name, in words.
 */
export function pageNameOf(file, blocks = []) {
  const base = path.basename(String(file));
  if (Object.hasOwn(PAGE_NAMES, base)) return PAGE_NAMES[base];
  if (base.endsWith('-explainer.html')) return 'Explainer';
  const first = headingsOf(blocks)[0];
  if (first && isSummaryHeading(first)) {
    const words = base.replace(/\.md$/i, '').replace(/[-_]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  if (first && first.text.trim() !== '') return plainText(first.text.split(':')[0]).trim();
  return base;
}

/**
 * A stamp as a `<time>` with no text, after `lead`, the words that hold only
 * beside a time (" · ", " since "). The reader's own local time goes in when
 * the page opens (`localTimes` in `family.js`), and `family.css` shows the
 * lead before it. The page never prints a time of its own: UTC reads wrong
 * beside the local times of the pages around it, and a local one would make a
 * redrawn page differ from machine to machine. With no script neither shows.
 */
export function timeElement(stamp, lead) {
  return `<time datetime="${escapeHtml(stamp)}" data-lead="${escapeHtml(lead)}"></time>`;
}

/**
 * The page's text. A `template` (see `page-specification.mjs`) keeps the
 * title, the line, the summary card and the foot, replaces the tiles and puts
 * its views where the sections would be: `template.clause(run)` is the words
 * its line gains, and `template.compose(context)`, whose context holds the
 * document's `markdown` as read beside its blocks, returns `{head, tiles,
 * views, consumed, rows, facts}` — parts before the summary card, the tiles in
 * place of the common ones, the views after them, the sections it drew itself,
 * the contents' rows in page order and, optionally, more `[key, value]` facts
 * for the body and `preamble: false` when it drew the blocks before the first
 * section itself. Every other section follows as written.
 */
export function drawPage({ file, markdown, run = null, template = null }) {
  const { css, js } = familyAssets();
  const blocks = readMarkdown(markdown);
  const base = path.basename(String(file));
  const name = pageNameOf(base, blocks);
  const options = { link: linkFor(run), picture: defaultPicture };

  // A document that opens on its summary has no title of its own: the page's
  // name titles it, and the summary stays in the card.
  const firstAt = blocks.findIndex(block => block.type === 'heading');
  const titleAt = firstAt !== -1 && isSummaryHeading(blocks[firstAt]) ? -1 : firstAt;
  const titleBlock = titleAt === -1 ? null : blocks[titleAt];
  const untitled = firstAt === -1 ? base : name;
  const rest = titleAt === -1 ? blocks : [...blocks.slice(0, titleAt), ...blocks.slice(titleAt + 1)];
  const { preamble, sections } = sectionsOf(rest);
  const summary = SUMMARY_HEADINGS.map(heading => sections.find(section => sameHeading(section.heading.text, heading))).filter(Boolean);
  const others = sections.filter(section => !summary.includes(section));

  const rowOf = section => ({ heading: section.heading, subs: headingsOf(section.blocks).filter(heading => heading.level === 3) });
  const summaryRow = summary.length ? { heading: summary[0].heading, subs: [] } : null;
  const composed = template ? template.compose({ blocks, markdown, sections, preamble, summary, others, options, run, file: base, rowOf, summaryRow }) : null;
  const shown = composed ? others.filter(section => !composed.consumed.has(section)) : others;
  const rows = [];
  if (composed) rows.push(...composed.rows);
  else if (summaryRow) rows.push(summaryRow);
  for (const section of shown) rows.push(rowOf(section));

  const title = titleBlock
    ? `<h1 class="t-title" id="${escapeHtml(titleBlock.id)}">${inlineHtml(titleBlock.text, options)}</h1>`
    : `<h1 class="t-title">${escapeHtml(untitled)}</h1>`;
  const header = [`<header>`, titleBlock || name !== untitled ? `<div class="over">${escapeHtml(name)}</div>` : null, title, writtenLine(run, template ? template.clause(run) : ''), `</header>`].filter(Boolean).join('\n');

  const parts = [header];
  if (rows.length) parts.push(contentsFold(rows));
  if (composed) parts.push(...composed.head);
  if (summary.length) parts.push(summaryCard(summary, options));
  const tiles = composed ? composed.tiles : tilesOf({ sections: others.length, decisions: itemsUnder(summary, 'Key Decisions'), risks: itemsUnder(summary, 'Open Questions / Risks') });
  if (tiles) parts.push(tiles);
  if (composed) parts.push(...composed.views);
  if (preamble.length && !(composed && composed.preamble === false)) parts.push(blocksHtml(preamble, options));
  for (const section of shown) parts.push(blocksHtml([section.heading, ...section.blocks], options));

  const foot = `<footer class="fs-foot t-meta">Source: <span class="fam-link" data-kind="source" data-href="${escapeHtml(base)}"><code>${escapeHtml(base)}</code></span></footer>`;
  const main = `<main class="doc-main">\n<div class="pad doc-flow">\n${parts.join('\n')}\n</div>\n${foot}\n</main>`;
  const body = rows.length ? `<div class="doc-split">\n${contentsSide(rows)}\n${main}\n</div>` : main;

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(titleBlock ? plainText(titleBlock.text) : untitled)}</title>`,
    `<style>\n${css.replace(/<\/style/gi, '<\\/style')}</style>`,
    '</head>',
    `<body class="fam"${bodyFacts(name, run, composed && Array.isArray(composed.facts) ? composed.facts : [])}>`,
    body,
    `<script>\n${js.replace(/<\/script/gi, '<\\/script')}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** The explainer's two marked places, each a pair of comments its writer leaves with nothing between them. */
export const EXPLAINER_PLACES = Object.freeze({
  styles: ['<!-- family:styles -->', '<!-- /family:styles -->'],
  bar: ['<!-- family:bar -->', '<!-- /family:bar -->'],
});

/** Whether a page holds both marked places, each pair once and in order. */
export function isMarkedExplainer(text) {
  return Object.values(EXPLAINER_PLACES).every(([open, close]) => {
    const from = text.indexOf(open);
    const to = text.indexOf(close);
    return from !== -1 && to > from && text.indexOf(open, from + 1) === -1 && text.indexOf(close, to + 1) === -1;
  });
}

/**
 * An explainer filled: the first marked place holds one `<style>` with
 * `family.css`, the second one `<script>` with `family.js`, and the body
 * carries the family's root class and the page's facts as `drawPage` writes
 * them. The page's own words, sections and links are left as written. Filling
 * a filled page again gives the same text. Returns null for a page that does
 * not hold both marked places, which is left byte for byte.
 */
export function fillExplainer({ text, file, run = null }) {
  if (!isMarkedExplainer(text)) return null;
  const { css, js } = familyAssets();
  const between = (source, [open, close], inner) => {
    const from = source.indexOf(open) + open.length;
    return source.slice(0, from) + inner + source.slice(source.indexOf(close));
  };
  let filled = between(text, EXPLAINER_PLACES.styles, `<style>\n${css.replace(/<\/style/gi, '<\\/style')}</style>`);
  filled = between(filled, EXPLAINER_PLACES.bar, `<script>\n${js.replace(/<\/script/gi, '<\\/script')}</script>`);
  const body = /<body\b([^>]*)>/i.exec(filled);
  if (body === null) return filled;
  let attrs = body[1].replace(/\s+data-fam-[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*)/gi, '');
  const cls = /(\sclass\s*=\s*)(["'])([^"']*)\2/i.exec(attrs);
  if (cls === null) attrs = ` class="fam"${attrs}`;
  else if (!cls[3].split(/\s+/).includes('fam')) {
    attrs = attrs.slice(0, cls.index) + `${cls[1]}${cls[2]}${cls[3] === '' ? 'fam' : `fam ${cls[3]}`}${cls[2]}` + attrs.slice(cls.index + cls[0].length);
  }
  const tag = `<body${attrs.replace(/\s+$/, '')}${bodyFacts(pageNameOf(file), run)}>`;
  return filled.slice(0, body.index) + tag + filled.slice(body.index + body[0].length);
}

/** The body's facts: the page's name, inside a run its title, its address and the way to the run directory, then a template's own. */
function bodyFacts(name, run, more = []) {
  const facts = [['data-fam-name', name]];
  if (run) {
    facts.push(['data-fam-title', run.title ?? '']);
    if (run.page) facts.push(['data-fam-page', run.page]);
    facts.push(['data-fam-root', run.root ?? '.']);
  }
  facts.push(...more);
  return facts.map(([key, value]) => ` ${key}="${escapeHtml(value)}"`).join('');
}

/**
 * "Written by the phase <title> · <time>", the time only once the phase
 * completed and its stamp whole in the line's title; absent with no run. A
 * template's `clause` ends it.
 */
function writtenLine(run, clause = '') {
  if (!run || !run.phase || !run.phase.title) return null;
  const stamp = String(run.phase.completed ?? '');
  const timed = stamp !== '' && !Number.isNaN(Date.parse(stamp));
  const time = timed ? timeElement(stamp, ' · ') : '';
  return `<div class="t-meta"${timed ? ` title="${escapeHtml(stamp)}"` : ''}>Written by the phase ${escapeHtml(run.phase.title)}${time}${clause === '' ? '' : ` · ${escapeHtml(clause)}`}</div>`;
}

/** The blocks before the first section, and each section: a first- or second-level heading and what follows it. */
export function sectionsOf(blocks) {
  const preamble = [];
  const sections = [];
  for (const block of blocks) {
    if (block.type === 'heading' && block.level <= 2) sections.push({ heading: block, blocks: [] });
    else if (sections.length) sections[sections.length - 1].blocks.push(block);
    else preamble.push(block);
  }
  return { preamble, sections };
}

export function sameHeading(text, heading) {
  return plainText(text).trim().toLowerCase() === heading.toLowerCase();
}

/** Inline markdown as plain text: marks and link addresses taken out. */
export function plainText(text) {
  return String(text)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/[`*]/g, '')
    .replace(/(^|\W)_+|_+(?=\W|$)/g, '$1');
}

/** An entry that says there is none of what it is listed under, up to where an explanation starts. */
const NONE = /^(?:there (?:is|are) )?(?:none|nothing|n\/a|no (?:(?:open|known) )?(?:question|risk|decision)s?(?: (?:or|and) (?:question|risk|decision)s?)?)(?: (?:open|known|left|remaining|so far|yet|identified|at this time|at present|at the moment|for now))*(?=\s*$|[.:;](?:\s|$)|\s*[([—]|\s[-–]\s)/i;

/** What names something after all: "None, except the retry limit". */
const EXCEPTED = /\b(?:but|except|apart from|other than|only)\b/i;

/** What an explanation names an open point with: "The retry limit is still open", "The date has to be agreed". */
const STILL_OPEN = new RegExp([
  String.raw`\b(?:is|are|stays?|remains?|still) (?:still )?(?:open|undecided|unresolved|unsettled|unclear)\b`,
  String.raw`\b(?:(?:is|are) (?:still )?not(?: yet)?|not yet) (?:settled|decided|agreed|confirmed|known|clear)\b`,
  String.raw`\b(?:(?:has|have|needs?)|still) to be (?:settled|decided|agreed|confirmed|clarified)\b`,
].join('|'), 'i');

/** Whether an explanation names a point still open. A clause that opens on a no names none: "Nothing is still open". */
function namesOpenPoint(explanation) {
  return explanation.split(/[.;:!?—]\s*|\s[-–]\s/).some(clause => STILL_OPEN.test(clause) && !/^\W*(?:no|none|nothing|neither)\b/i.test(clause));
}

/** Whether `text`, an entry of a list, only says that there is none; one in doubt does not. */
export function saysNone(text) {
  const said = plainText(text).replace(/\s+/g, ' ').trim();
  const none = NONE.exec(said);
  return none !== null && !EXCEPTED.test(said) && !namesOpenPoint(said.slice(none[0].length));
}

/** How many of a list's `items` name something. One with more than a line of text always does. */
export function countItems(items) {
  return items.filter(({ blocks }) => !(blocks.length === 1 && blocks[0].type === 'paragraph' && saysNone(blocks[0].text))).length;
}

/** A tile's label for `count`: `one` for a single one, else `many`. */
export const labelFor = (count, one, many) => (count === 1 ? one : many);

/** The count of top-level list items under the summary section named `heading`, without one that only says there is none. */
export function itemsUnder(summary, heading) {
  const section = summary.find(each => sameHeading(each.heading.text, heading));
  if (!section) return 0;
  return section.blocks.filter(block => block.type === 'list').reduce((sum, list) => sum + countItems(list.items), 0);
}

function summaryCard(summary, options) {
  const parts = summary.map((section, at) => {
    const heading = `<h2 class="over${at ? ' doc-sub' : ''}" id="${escapeHtml(section.heading.id)}">${inlineHtml(section.heading.text, options)}</h2>`;
    return `${heading}\n${blocksHtml(section.blocks, options)}`;
  });
  return `<section class="card flat fs-sum">\n${parts.join('\n')}\n</section>`;
}

function tilesOf({ sections, decisions, risks }) {
  const tiles = [
    [sections, labelFor(sections, 'section', 'sections')],
    [decisions, labelFor(decisions, 'decision', 'decisions')],
    [risks, labelFor(risks, 'open question or risk', 'open questions and risks')],
  ].filter(([count]) => count > 0);
  if (!tiles.length) return null;
  return `<div class="doc-tiles">${tiles.map(([count, label]) => `<span><b>${count}</b>${label}</span>`).join('')}</div>`;
}

/** The count a contents row ends with: its own when a template gives one, else its third-level headings. */
function countOf(subs, count) {
  const n = count ?? subs.length;
  return n ? `<span class="end">${n}</span>` : '';
}

const TOC_TEXT = { link: () => ({ kind: 'none' }), picture: () => false };

/** The contents beside the text: one row per section, its third-level headings under it. */
function contentsSide(rows) {
  const lines = rows.flatMap(({ heading, subs, count }) => [
    `<a class="row" href="#${escapeHtml(heading.id)}" data-section="${escapeHtml(heading.id)}"><span class="doc-w">${inlineHtml(heading.text, TOC_TEXT)}</span>${countOf(subs, count)}</a>`,
    ...subs.map(sub => `<a class="row fs-sub" href="#${escapeHtml(sub.id)}" data-under="${escapeHtml(heading.id)}"><span class="doc-w">${inlineHtml(sub.text, TOC_TEXT)}</span></a>`),
  ]);
  return `<nav class="side fs-toc" aria-label="Contents">\n<div class="over">Contents</div>\n${lines.join('\n')}\n</nav>`;
}

/** The contents as a closed fold above the text, shown under 900 px. */
function contentsFold(rows) {
  const lines = rows.flatMap(({ heading, subs, count }) => [
    `<a class="row" href="#${escapeHtml(heading.id)}"><span class="doc-w">${inlineHtml(heading.text, TOC_TEXT)}</span>${countOf(subs, count)}</a>`,
    ...subs.map(sub => `<a class="row fs-sub" href="#${escapeHtml(sub.id)}"><span class="doc-w">${inlineHtml(sub.text, TOC_TEXT)}</span></a>`),
  ]);
  const count = rows.length === 1 ? '1 heading' : `${rows.length} headings`;
  return `<details class="fs-tocfold">\n<summary class="fold"><span class="caret">▸</span><span class="doc-w">Contents</span><span class="end">${count}</span></summary>\n<div class="foldbody">\n${lines.join('\n')}\n</div>\n</details>`;
}

/**
 * How an address is carried on this page: an in-page anchor as a link; a
 * relative path to a document of the run that has a page as a page span,
 * addressed to that page from this one; any other relative path as a file
 * span; a web address as a web span; any other scheme as its text alone.
 */
function linkFor(run) {
  return href => {
    const carried = defaultLink(href);
    if (carried.kind !== 'file' || !run || !run.pages || !run.document) return carried;
    const hash = href.indexOf('#');
    const target = hash === -1 ? href : href.slice(0, hash);
    const fragment = hash === -1 ? '' : href.slice(hash);
    if (target === '' || target.startsWith('/')) return carried;
    const from = path.posix.dirname(run.document);
    const document = path.posix.normalize(path.posix.join(from, target.replace(/\\/g, '/')));
    if (!run.pages.has(document)) return carried;
    const page = document.replace(/\.md$/i, '.html');
    return { kind: 'page', href: `${path.posix.relative(from, page)}${fragment}` };
  };
}
