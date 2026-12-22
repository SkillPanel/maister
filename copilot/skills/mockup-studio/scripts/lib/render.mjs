/**
 * The markup a turn publishes: one page per screen, the version's gallery and
 * the `.mockups.json` manifest.
 *
 * A page is `assets/template.html` filled in one pass with a function
 * replacer, so content holding `$&`, `$1` or a placeholder's own spelling is
 * written as it is. Titles are HTML-escaped. The page is the screen alone: no
 * title bar, no navigation, no script. The content is `<style>{css}</style>`
 * and `<div id="mockup-content">{html}</div>` inside `<main id="mockup-container">`
 * — the markup the end-to-end verifier takes a screen's html and css from.
 * Annotations go into the flat `.mockups.json` with the screens a turn sends
 * and are drawn nowhere.
 *
 * A link to another screen is a plain link to its sibling `<slug>.html` page,
 * which resolves the same inside its version folder and in its flat copy one
 * level up. The gallery is one self-contained page: inline CSS, nothing loaded
 * from outside. After a publish it hands over to the shell at its version with
 * one inline script; with scripts off, and in a preview, it is a plain list of
 * the version's screens, each a link to its sibling page.
 *
 * A phone screen is one another screen of the version names as its `phone`.
 * Its page holds the container to `PHONE_WIDTH`, centred; in the gallery it is
 * the "Phone" link of the screen that names it. Every other screen is drawn at
 * the app's own width.
 *
 * A written version's page is its `scope.md` rendered: self-contained like the
 * gallery and on its base styles, with no script, every text escaped and no
 * markdown formatting read. Each section is anchored by its slug; marked items
 * are highlighted, removed ones struck through, and a changed item shows the
 * text it replaced.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

import { commandPrefix } from '../../../../lib/host.mjs';
import { PHONE_WIDTH } from './shapes.mjs';

const PLACEHOLDER = /\{\{(TITLE|BODY|CONTENT)\}\}/g;

/** The slugs of the version's phone screens: those another screen names as its `phone`. */
const phoneSlugs = screens => new Set(screens.map(screen => screen.phone).filter(Boolean));

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A value as JSON that is safe inside a `<script>` element: no `<` can close it. */
export function scriptJson(value) {
  return JSON.stringify(value ?? []).replace(/</g, '\\u003c');
}

/**
 * One screen's page. `screens` is the version's `[{slug, title, phone?}]`, to
 * tell a phone screen, whose `<body>` carries the class the template holds the
 * container to a phone's width by.
 */
export function renderPage(template, screen, screens) {
  const values = {
    TITLE: escapeHtml(screen.title),
    BODY: phoneSlugs(screens).has(screen.slug) ? ' class="phone"' : '',
    CONTENT: `<style>${screen.css ?? ''}</style>\n<div id="mockup-content">${screen.html ?? ''}</div>`,
  };
  return template.replace(PLACEHOLDER, (_, key) => values[key]);
}

const GALLERY_CSS = `
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #f5f5f5; color: #222; }
header { padding: 1rem 1.5rem; background: #fff; border-bottom: 1px solid #ddd; }
header h1 { margin: 0 0 0.25rem; font-size: 1.2rem; }
header p { margin: 0.25rem 0 0; color: #555; font-size: 0.9rem; white-space: pre-wrap; }
header a { color: #0066cc; font-size: 0.85rem; }
`;

const LIST_CSS = `
main.screens { max-width: 860px; padding: 1rem 1.5rem; }
.screens ul { margin: 0; padding-left: 1.25rem; }
.screens li { margin: 0.35rem 0; }
.screens a { color: #0066cc; }
`;

/** A screen's line in the plain list: its link, then what marks it, a phone version as a link of its own. */
function screenItem(screen) {
  const marks = [
    screen.changed ? 'Changed' : '',
    screen.phone ? `<a href="${escapeHtml(screen.phone)}.html">Phone</a>` : '',
    screen.existing && !screen.base ? 'Not from the current screen' : '',
  ].filter(Boolean);
  return `<li><a href="${escapeHtml(screen.slug)}.html">${escapeHtml(screen.title)}</a>${marks.length ? ` — ${marks.join(' · ')}` : ''}</li>`;
}

/**
 * The version's gallery, `versions/<version>/index.html`. `bases` are the
 * references the version keeps a copy of, `[{base, name}]`, each linked under
 * "Current screens:". With `handOver` (a publish, never a preview) one inline
 * script replaces the address with the shell's at this version, so Back does
 * not return here; with scripts off, the page is a plain list of the
 * version's screens, each a link to its page, a phone version reached by its
 * screen's "Phone" link. No frame, no preview, no link to another version.
 * A version holding a screen marked `base_stale` names, in one header line,
 * the reference pages it was drawn on that may be out of date, and how a
 * person checks them.
 */
export function renderGallery({ version, note, screens, bases = [], handOver = false }) {
  const changedCount = screens.filter(screen => screen.changed).length;
  const shell = `../../index.html#${version}`;
  const current = bases.map(each => `<a href="base/${escapeHtml(each.base)}.html">${escapeHtml(each.name)}</a>`).join(', ');
  const phones = phoneSlugs(screens);
  const items = screens.filter(screen => !phones.has(screen.slug)).map(screenItem);
  const staleNames = [...new Set(screens.filter(screen => screen.base_stale === true).map(screen => screen.existing ?? screen.base))];
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<link rel="icon" href="data:,">',
    `<title>Mockups ${escapeHtml(version)}</title>`,
    handOver ? `<script>location.replace(${scriptJson(shell)});</script>` : '',
    `<style>${GALLERY_CSS}${LIST_CSS}</style>`,
    '</head>',
    '<body>',
    '<header>',
    `<h1>Mockups ${escapeHtml(version)} — ${changedCount} of ${screens.length} screens changed</h1>`,
    note ? `<p>${escapeHtml(note)}</p>` : '',
    `<p><a href="${escapeHtml(shell)}">Open all versions</a></p>`,
    current ? `<p>Current screens: ${current}</p>` : '',
    staleNames.length
      ? `<p>Drawn on reference pages that may be out of date: ${escapeHtml(staleNames.join(', '))}. Run ${escapeHtml(commandPrefix())}mockup-studio --ground to check them.</p>`
      : '',
    '</header>',
    `<main class="screens"><ul>\n${items.join('\n')}\n</ul></main>`,
    '</body>',
    '</html>',
    '',
  ].filter(line => line !== '').join('\n');
}

/**
 * The `.mockups.json` document: `latestId` is the first changed slug, else the
 * first screen. `screens` are the version's resolved screens, in order.
 */
export function mockupsJson(screens) {
  const firstChanged = screens.find(screen => screen.changed);
  return {
    latestId: (firstChanged ?? screens[0]).slug,
    mockups: screens.map(screen => ({
      id: screen.slug,
      title: screen.title,
      html: screen.html ?? '',
      css: screen.css ?? '',
      annotations: screen.annotations ?? [],
    })),
  };
}

/** The written scope page's base styles, as that page has always carried them. */
const SCOPE_BASE_CSS = `
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #f5f5f5; color: #222; }
header { padding: 1rem 1.5rem; background: #fff; border-bottom: 1px solid #ddd; }
header h1 { margin: 0 0 0.25rem; font-size: 1.2rem; }
header p { margin: 0.25rem 0 0; color: #555; font-size: 0.9rem; white-space: pre-wrap; }
header a { color: #0066cc; font-size: 0.85rem; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 1.5rem; padding: 1.5rem; }
.card { display: block; background: #fff; border: 1px solid #e0e0e0; border-radius: 6px; overflow: hidden; text-decoration: none; color: inherit; }
.card:hover { box-shadow: 0 4px 12px rgba(0,0,0,0.1); }
.card-title { display: flex; justify-content: space-between; gap: 0.5rem; padding: 0.75rem 1rem; font-weight: 600; font-size: 0.9rem; border-bottom: 1px solid #eee; background: #fafafa; }
.changed { font-size: 0.75rem; font-weight: 600; color: #fff; background: #2563eb; border-radius: 3px; padding: 0.1rem 0.4rem; }
.unbased { font-size: 0.75rem; font-weight: 600; color: #7c2d12; background: #ffedd5; border-radius: 3px; padding: 0.1rem 0.4rem; }
.marks { display: flex; gap: 0.35rem; align-items: flex-start; flex-shrink: 0; }
.preview { height: 230px; overflow: hidden; background: #fff; }
.preview iframe { width: 1280px; height: 820px; border: 0; transform: scale(0.27); transform-origin: top left; pointer-events: none; }
.preview.phone { background: #f5f5f5; }
.preview.phone iframe { width: ${PHONE_WIDTH}px; height: 844px; margin-left: calc(50% - ${Math.round(PHONE_WIDTH * 0.27 / 2)}px); background: #fff; }
.phone-mark { font-size: 0.75rem; font-weight: 600; color: #3730a3; background: #e0e7ff; border-radius: 3px; padding: 0.1rem 0.4rem; }
`;

const SCOPE_CSS = `
main.scope { max-width: 860px; margin: 0 auto; padding: 1.5rem; }
.scope section { background: #fff; border: 1px solid #e0e0e0; border-radius: 6px; padding: 1rem 1.25rem; margin-bottom: 1rem; }
.scope h2 { display: flex; align-items: center; gap: 0.5rem; margin: 0 0 0.5rem; font-size: 1.05rem; }
.scope p { margin: 0.5rem 0; color: #444; white-space: pre-wrap; }
.scope ul { margin: 0.5rem 0; padding-left: 1.25rem; }
.scope li { margin: 0.25rem 0; padding: 0.15rem 0.35rem; border-radius: 3px; }
.scope .lead { margin-bottom: 1rem; }
.added, .removed { font-size: 0.75rem; font-weight: 600; color: #fff; border-radius: 3px; padding: 0.1rem 0.4rem; margin-right: 0.4rem; }
.added { background: #15803d; }
.removed { background: #6b7280; }
li .changed { margin-right: 0.4rem; }
li.mark-added { background: #f0fdf4; }
li.mark-changed { background: #eff6ff; }
li.mark-removed { color: #6b7280; }
li.mark-removed .text { text-decoration: line-through; }
.was { display: block; color: #6b7280; font-size: 0.85rem; text-decoration: line-through; }
`;

const BADGE = { added: 'Added', changed: 'Changed', removed: 'Removed' };

function scopeItem(item) {
  const badge = item.mark ? `<span class="${item.mark}">${BADGE[item.mark]}</span>` : '';
  const was = item.mark === 'changed' && item.was !== null ? `<span class="was">was: ${escapeHtml(item.was)}</span>` : '';
  return `<li${item.mark ? ` class="mark-${item.mark}"` : ''}>${badge}<span class="text">${escapeHtml(item.text)}</span>${was}</li>`;
}

/** Prose blocks as escaped paragraphs and each run of items as one list, in file order. */
function scopeBlocks(blocks) {
  const out = [];
  let list = [];
  const close = () => {
    if (list.length) out.push(`<ul>${list.join('')}</ul>`);
    list = [];
  };
  for (const block of blocks) {
    if (block.kind === 'item') list.push(scopeItem(block));
    else {
      close();
      out.push(`<p>${escapeHtml(block.text)}</p>`);
    }
  }
  close();
  return out.join('\n');
}

/**
 * A written version's page, `versions/<version>/index.html`. `scope` is the
 * parsed `scope.md`, `sections` the check's `[{slug, …}]` in the same order,
 * `changed` the slugs of the sections holding a mark, `parent` and
 * `parentFormat` the version it was written on (null for none),
 * `parentPage` whether a written parent has its rendered `index.html` (one
 * written by hand has only its `scope.md`, which is linked then), and
 * `earlier` whether that version is a written one the marks were checked
 * against.
 */
export function renderScope({ version, note, parent, parentFormat, parentPage, earlier, scope, sections, changed }) {
  const marked = new Set(changed);
  let parentLink = '';
  if (parent) {
    parentLink = parentFormat === 'scope'
      ? `<a href="../${parent}/${parentPage ? 'index.html' : 'scope.md'}">Previous version: ${escapeHtml(parent)}</a>`
      : `<a href="../${parent}/${parentFormat === 'ascii' ? 'ascii-mockups.md' : 'index.html'}">Written from the screens of ${escapeHtml(parent)}</a>`;
  }
  const body = scope.sections.map((section, at) => {
    const slug = sections[at].slug;
    return [
      `<section id="${escapeHtml(slug)}">`,
      `<h2>${escapeHtml(section.heading)}${marked.has(slug) ? '<span class="changed">Changed</span>' : ''}</h2>`,
      scopeBlocks(section.blocks),
      '</section>',
    ].filter(line => line !== '').join('\n');
  });
  const lead = scope.lead.length ? `<div class="lead">${scopeBlocks(scope.lead)}</div>` : '';
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<link rel="icon" href="data:,">',
    `<title>Written scope ${escapeHtml(version)}</title>`,
    `<style>${SCOPE_BASE_CSS}${SCOPE_CSS}</style>`,
    '</head>',
    '<body>',
    '<header>',
    `<h1>Written scope ${escapeHtml(version)}${earlier ? ` — ${changed.length} of ${sections.length} sections changed` : ''}</h1>`,
    scope.title !== null ? `<p><strong>${escapeHtml(scope.title)}</strong></p>` : '',
    note ? `<p>${escapeHtml(note)}</p>` : '',
    parentLink ? `<p>${parentLink}</p>` : '',
    '<p><a href="scope.md">scope.md</a></p>',
    '</header>',
    `<main class="scope">${lead}${body.join('\n')}</main>`,
    '</body>',
    '</html>',
    '',
  ].filter(line => line !== '').join('\n');
}
