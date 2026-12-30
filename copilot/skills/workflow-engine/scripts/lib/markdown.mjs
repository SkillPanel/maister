/**
 * The markdown reader the document pages are drawn from.
 *
 * `readMarkdown(text)` returns the document as a list of blocks and
 * `slugOf(heading)` a heading's anchor before any repeat suffix. Both are pure
 * and read no file. `blocksHtml` and `inlineHtml` turn blocks and inline text
 * into the page's markup.
 *
 * The subset converted: ATX headings, paragraphs with hard breaks (two spaces
 * or a backslash at a line's end), bulleted and numbered lists nested by
 * indentation, task items (`[ ]`, `[x]`, `[~]`), pipe tables with their
 * separator row, fenced and indented blocks, block quotes, inline code,
 * emphasis and strong emphasis, links, pictures, rules and a backslash before
 * a punctuation mark. Anything else is shown as the text it is: raw HTML is
 * escaped, a setext heading is a paragraph (and a rule), a footnote or a
 * reference-style link keeps its own characters. Nothing is dropped, and no
 * markdown text reaches the page unescaped.
 *
 * Every heading carries an anchor by the explainer check's slug rule
 * (`skills/orchestrator-framework/scripts/check-explainer.mjs`), so a link into
 * a page written before the pages were drawn still lands; a test holds the
 * two rules equal.
 *
 * A block is one of:
 *   {type: 'heading', level, text, id}
 *   {type: 'paragraph', text}          (lines joined by \n; a hard break is BREAK)
 *   {type: 'list', ordered, start, tight, items: [{task, blocks}]}
 *                                      (task: null, 'open', 'done' or 'struck')
 *   {type: 'table', align, head, rows} (align: null, 'left', 'center' or 'right')
 *   {type: 'code', text}               (every character kept)
 *   {type: 'quote', blocks}
 *   {type: 'rule'}
 */

import { escapeHtml } from '../../../mockup-studio/scripts/lib/render.mjs';

/** The mark a paragraph carries where a line breaks: a private-use character no document holds. */
export const BREAK = '';

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( {0,3})([-+*]|(\d{1,9})([.)]))(?:([ \t]+)(.*))?$/;
const SEPARATOR = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const TASK = /^\[([ xX~])\](?:[ \t]+|$)/;
const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

/** The document as blocks, every heading carrying its anchor. */
export function readMarkdown(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = parseBlocks(lines);
  const taken = new Set();
  const repeats = new Map();
  for (const heading of headingsOf(blocks)) {
    const base = slugOf(heading.text);
    let id = base;
    if (taken.has(base)) {
      let count = repeats.get(base) ?? 0;
      do {
        count += 1;
        id = `${base}-${count}`;
      } while (taken.has(id));
      repeats.set(base, count);
    }
    taken.add(id);
    heading.id = id;
  }
  return blocks;
}

/**
 * A heading's slug, before any repeat suffix: inline code marks and `*`
 * removed, a link replaced by its text, lowercased, every character but a
 * letter, a mark, a number, `_`, `-` or a space deleted, each space turned
 * into `-`.
 */
export function slugOf(heading) {
  return String(heading)
    .replace(/[`*]/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, '')
    .replace(/ /g, '-');
}

/** Every heading block, in document order, nested ones included. */
export function headingsOf(blocks) {
  const found = [];
  const walk = list => {
    for (const block of list) {
      if (block.type === 'heading') found.push(block);
      else if (block.type === 'quote') walk(block.blocks);
      else if (block.type === 'list') for (const item of block.items) walk(item.blocks);
    }
  };
  walk(blocks);
  return found;
}

// ---------------------------------------------------------------- blocks

function isBlank(line) {
  return /^[ \t]*$/.test(line);
}

/** The columns of a line's leading whitespace, a tab reaching the next multiple of four. */
function indentOf(line) {
  let columns = 0;
  for (const char of line) {
    if (char === ' ') columns += 1;
    else if (char === '\t') columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

/** The line with up to `n` columns of leading whitespace removed; a tab that overshoots leaves spaces. */
function stripIndent(line, n) {
  let columns = 0;
  let i = 0;
  while (i < line.length && columns < n) {
    if (line[i] === ' ') columns += 1;
    else if (line[i] === '\t') {
      const next = columns + 4 - (columns % 4);
      if (next > n) return ' '.repeat(next - n) + line.slice(i + 1);
      columns = next;
    } else break;
    i += 1;
  }
  return line.slice(i);
}

function fenceOf(line) {
  const match = FENCE.exec(line);
  if (!match) return null;
  if (match[2][0] === '`' && match[3].includes('`')) return null;
  return { indent: match[1].length, marker: match[2] };
}

function isFenceClose(line, fence) {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  return match !== null && match[1][0] === fence.marker[0] && match[1].length >= fence.marker.length;
}

function itemOf(line) {
  if (RULE.test(line)) return null;
  const match = ITEM.exec(line);
  if (!match) return null;
  const indent = match[1].length;
  const marker = match[2];
  const spaces = match[5] ?? '';
  const rest = match[6] ?? '';
  const width = indent + marker.length;
  const gap = rest === '' ? 1 : indentOf(' '.repeat(width) + spaces) - width;
  const content = width + (gap > 4 ? 1 : Math.max(gap, 1));
  const text = gap > 4 ? ' '.repeat(gap - 1) + rest : rest;
  return {
    ordered: match[3] !== undefined,
    kind: match[3] !== undefined ? match[4] : marker,
    start: match[3] !== undefined ? Number(match[3]) : null,
    content,
    text,
  };
}

function splitRow(line) {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells = [];
  let cell = '';
  for (let i = 0; i < row.length; i += 1) {
    if (row[i] === '\\' && row[i + 1] === '|') {
      cell += '|';
      i += 1;
    } else if (row[i] === '|') {
      cells.push(cell.trim());
      cell = '';
    } else cell += row[i];
  }
  cells.push(cell.trim());
  return cells;
}

function alignOf(cell) {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return null;
}

function isTableStart(lines, i) {
  if (i + 1 >= lines.length || !lines[i].includes('|')) return false;
  const separator = lines[i + 1];
  if (!separator.includes('|') || !SEPARATOR.test(separator)) return false;
  return splitRow(lines[i]).length === splitRow(separator).length;
}

/** Whether a line opens a block that ends a paragraph. */
function opensBlock(line, lines, i) {
  if (HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || fenceOf(line)) return true;
  const item = itemOf(line);
  if (item && item.text.trim() !== '' && (!item.ordered || item.start === 1)) return true;
  return isTableStart(lines, i);
}

function parseBlocks(lines) {
  const blocks = [];
  let paragraph = null;
  const flush = () => {
    if (paragraph) blocks.push({ type: 'paragraph', text: joinParagraph(paragraph) });
    paragraph = null;
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      flush();
      i += 1;
      continue;
    }
    if (paragraph && (indentOf(line) >= 4 || !opensBlock(line, lines, i))) {
      paragraph.push(line);
      i += 1;
      continue;
    }
    flush();
    if (indentOf(line) >= 4) {
      const code = [];
      while (i < lines.length && (isBlank(lines[i]) || indentOf(lines[i]) >= 4)) code.push(stripIndent(lines[i++], 4));
      while (code.length && isBlank(code[code.length - 1])) code.pop();
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    const fence = fenceOf(line);
    if (fence) {
      const code = [];
      i += 1;
      while (i < lines.length && !isFenceClose(lines[i], fence)) code.push(stripIndent(lines[i++], fence.indent));
      i += 1;
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: (heading[2] ?? '').replace(/(?:^|[ \t]+)#+$/, '').trim(), id: null });
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      i += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted = [];
      while (i < lines.length && QUOTE.test(lines[i])) quoted.push(lines[i++].replace(QUOTE, ''));
      blocks.push({ type: 'quote', blocks: parseBlocks(quoted) });
      continue;
    }
    if (isTableStart(lines, i)) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map(alignOf);
      const rows = [];
      i += 2;
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|') && !HEADING.test(lines[i]) && !QUOTE.test(lines[i]) && !fenceOf(lines[i])) {
        rows.push(fitRow(splitRow(lines[i++]), head.length));
      }
      blocks.push({ type: 'table', align, head, rows });
      continue;
    }
    if (itemOf(line)) {
      i = parseList(lines, i, blocks);
      continue;
    }
    paragraph = [line];
    i += 1;
  }
  flush();
  return blocks;
}

/** A row cut to the table's width: a short row padded, the cells past the last kept in the last. */
function fitRow(cells, width) {
  if (cells.length === width) return cells;
  if (cells.length < width) return [...cells, ...Array(width - cells.length).fill('')];
  return [...cells.slice(0, width - 1), cells.slice(width - 1).join(' | ')];
}

/** A paragraph's lines as one text: each trimmed, a hard break marked where a line ends in two spaces or a backslash. */
function joinParagraph(lines) {
  return lines.map((line, at) => {
    const last = at === lines.length - 1;
    const trimmed = line.replace(/^[ \t]+/, '');
    if (!last && / {2,}$/.test(trimmed)) return `${trimmed.replace(/[ \t]+$/, '')}${BREAK}`;
    if (!last && /\\$/.test(trimmed)) return `${trimmed.slice(0, -1)}${BREAK}`;
    return trimmed.replace(/[ \t]+$/, '');
  }).join('\n');
}

function parseList(lines, i, blocks) {
  const first = itemOf(lines[i]);
  const list = { type: 'list', ordered: first.ordered, start: first.start, tight: true, items: [] };
  let blankBefore = false;
  while (i < lines.length) {
    const item = itemOf(lines[i]);
    if (!item || item.ordered !== first.ordered || item.kind !== first.kind) break;
    if (blankBefore) list.tight = false;
    const own = [item.text];
    i += 1;
    let fence = fenceOf(item.text);
    let lazy = fence === null && item.text.trim() !== '' && !HEADING.test(item.text);
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) {
        own.push('');
        i += 1;
        continue;
      }
      if (indentOf(line) >= item.content) {
        const inner = stripIndent(line, item.content);
        own.push(inner);
        i += 1;
        if (fence) {
          if (isFenceClose(inner, fence)) fence = null;
          lazy = false;
        } else {
          fence = fenceOf(inner);
          lazy = fence === null && !HEADING.test(inner) && !RULE.test(inner);
        }
        continue;
      }
      if (lazy && own[own.length - 1] !== '' && !opensBlock(line, lines, i) && !itemOf(line)) {
        own.push(line);
        i += 1;
        continue;
      }
      break;
    }
    let trailing = 0;
    while (own.length && own[own.length - 1] === '') {
      own.pop();
      trailing += 1;
    }
    blankBefore = trailing > 0;
    const task = TASK.exec(own[0]);
    if (task) own[0] = own[0].slice(task[0].length);
    const parsed = parseBlocks(own);
    if (own.some((line, at) => line === '' && at > 0 && at < own.length - 1) && parsed.length > 1) list.tight = false;
    list.items.push({ task: task ? taskOf(task[1]) : null, blocks: parsed });
  }
  blocks.push(list);
  return i;
}

function taskOf(mark) {
  if (mark === ' ') return 'open';
  if (mark === '~') return 'struck';
  return 'done';
}

// ---------------------------------------------------------------- inline

/**
 * Inline text as markup. `link(href)` says how an address is carried:
 * `{kind: 'anchor' | 'page' | 'file' | 'web' | 'source', href}` drawn as a link
 * (an anchor) or a span with `data-kind` and `data-href`, or `{kind: 'none'}`
 * for the text alone. `picture(src)` says whether a picture's address is drawn
 * as an image (true) or as its alternative text and the address (false).
 */
export function inlineHtml(text, options = {}) {
  const context = { link: options.link ?? defaultLink, picture: options.picture ?? defaultPicture, links: options.links !== false };
  return inline(String(text ?? ''), context);
}

/** An address on a page with no run around it: an in-page anchor is a link, a web address a web span, a relative path a file span. */
export function defaultLink(href) {
  if (href.startsWith('#')) return { kind: 'anchor', href };
  if (/^https?:/i.test(href) || href.startsWith('//')) return { kind: 'web', href };
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(href)) return { kind: 'none' };
  return { kind: 'file', href };
}

/** A picture by a relative path is drawn; any other address is shown as text. */
export function defaultPicture(src) {
  return !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(src) && !src.startsWith('//') && !src.startsWith('/');
}

function inline(text, context) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === BREAK) {
      out += '<br>';
      i += 1;
      continue;
    }
    if (char === '\\' && i + 1 < text.length && PUNCTUATION.test(text[i + 1])) {
      out += escapeHtml(text[i + 1]);
      i += 2;
      continue;
    }
    if (char === '`') {
      const span = codeSpan(text, i);
      if (span) {
        out += `<code>${escapeHtml(span.content)}</code>`;
        i = span.end;
        continue;
      }
      const run = runOf(text, i, '`');
      out += escapeHtml(text.slice(i, i + run));
      i += run;
      continue;
    }
    if (char === '!' && text[i + 1] === '[') {
      const found = bracketed(text, i + 1);
      if (found) {
        const alt = plain(found.label);
        out += context.picture(found.href)
          ? `<img src="${escapeHtml(found.href)}" alt="${escapeHtml(alt)}" loading="lazy">`
          : `${escapeHtml(alt)} ${escapeHtml(found.href)}`;
        i = found.end;
        continue;
      }
    }
    if (char === '[' && context.links) {
      const found = bracketed(text, i);
      if (found) {
        out += carried(inline(found.label, { ...context, links: false }), context.link(found.href));
        i = found.end;
        continue;
      }
    }
    if (char === '*' || char === '_') {
      const emphasis = emphasisAt(text, i, context);
      if (emphasis) {
        out += emphasis.html;
        i = emphasis.end;
        continue;
      }
      const run = runOf(text, i, char);
      out += escapeHtml(text.slice(i, i + run));
      i += run;
      continue;
    }
    out += escapeHtml(char);
    i += 1;
  }
  return out;
}

/** A link's text, carried as `link` said. */
function carried(html, how) {
  if (how.kind === 'anchor') return `<a href="${escapeHtml(how.href)}">${html}</a>`;
  if (how.kind === 'none') return html;
  return `<span class="fam-link" data-kind="${escapeHtml(how.kind)}" data-href="${escapeHtml(how.href)}">${html}</span>`;
}

function runOf(text, i, char) {
  let n = 0;
  while (text[i + n] === char) n += 1;
  return n;
}

function codeSpan(text, i) {
  const n = runOf(text, i, '`');
  let at = i + n;
  while (at < text.length) {
    const next = text.indexOf('`', at);
    if (next === -1) return null;
    const run = runOf(text, next, '`');
    if (run === n) {
      let content = text.slice(i + n, next).replace(new RegExp(BREAK, 'g'), ' ').replace(/\n/g, ' ');
      if (content.length > 2 && content.startsWith(' ') && content.endsWith(' ') && content.trim() !== '') content = content.slice(1, -1);
      return { content, end: next + run };
    }
    at = next + run;
  }
  return null;
}

/** `[label](address)` at `i`: the label, the address and the index after it, or null. */
function bracketed(text, i) {
  let depth = 0;
  let j = i;
  for (; j < text.length; j += 1) {
    if (text[j] === '\\') {
      j += 1;
      continue;
    }
    if (text[j] === '`') {
      const span = codeSpan(text, j);
      if (span) {
        j = span.end - 1;
        continue;
      }
    }
    if (text[j] === '[') depth += 1;
    else if (text[j] === ']') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  if (j >= text.length || text[j + 1] !== '(') return null;
  let k = j + 2;
  let href = '';
  if (text[k] === '<') {
    const close = text.indexOf('>', k);
    if (close === -1) return null;
    href = text.slice(k + 1, close);
    k = close + 1;
  } else {
    let parens = 0;
    for (; k < text.length; k += 1) {
      const c = text[k];
      if (c === '\\' && PUNCTUATION.test(text[k + 1] ?? '')) {
        href += text[k + 1];
        k += 1;
        continue;
      }
      if (/\s/.test(c)) break;
      if (c === '(') parens += 1;
      else if (c === ')') {
        if (parens === 0) break;
        parens -= 1;
      }
      href += c;
    }
  }
  if (text[k] !== ')' || href === '') return null;
  return { label: text.slice(i + 1, j), href, end: k + 1 };
}

/** The text of inline markdown, its marks taken out: a picture's alternative text. */
function plain(text) {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1').replace(/[`*_]/g, '');
}

function isSpace(char) {
  return char === undefined || /\s/.test(char) || char === BREAK;
}

function isWordChar(char) {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char);
}

/** Strong or plain emphasis opening at `i`, or null when no closing run fits. */
function emphasisAt(text, i, context) {
  const char = text[i];
  const run = runOf(text, i, char);
  if (char === '_' && isWordChar(text[i - 1])) return null;
  for (const size of run >= 2 ? [2, 1] : [1]) {
    if (isSpace(text[i + size])) continue;
    const close = closingRun(text, i + size, char, size);
    if (close === -1) continue;
    const inner = inline(text.slice(i + size, close), context);
    const tag = size === 2 ? 'strong' : 'em';
    return { html: `<${tag}>${inner}</${tag}>`, end: close + size };
  }
  return null;
}

/** Where a run of exactly `size` closing `char`s starts after `from`, skipping code and escapes; -1 when none. */
function closingRun(text, from, char, size) {
  let j = from;
  while (j < text.length) {
    const c = text[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '`') {
      const span = codeSpan(text, j);
      j = span ? span.end : j + runOf(text, j, '`');
      continue;
    }
    if (c === char) {
      const run = runOf(text, j, char);
      const closes = j > from && !isSpace(text[j - 1]) && (char !== '_' || !isWordChar(text[j + run]));
      if (closes && run === size) return j;
      if (closes && size === 1 && run > 1) {
        j += run;
        continue;
      }
      if (closes && size === 2 && run > 2) return j + run - 2;
      j += run;
      continue;
    }
    j += 1;
  }
  return -1;
}

// ---------------------------------------------------------------- markup

/**
 * Blocks as the page's markup. `options` is `inlineHtml`'s, and `headingClass`
 * maps a heading level to its class.
 */
export function blocksHtml(blocks, options = {}) {
  return blocks.map(block => blockHtml(block, options, false)).join('\n');
}

const HEADING_CLASS = { 1: 't-title', 2: 't-sect', 3: 't-row bf-h3' };

function blockHtml(block, options, bare) {
  switch (block.type) {
    case 'heading': {
      const level = block.level;
      const cls = (options.headingClass ?? HEADING_CLASS)[level];
      return `<h${level}${cls ? ` class="${cls}"` : ''} id="${escapeHtml(block.id ?? '')}">${inlineHtml(block.text, options)}</h${level}>`;
    }
    case 'paragraph':
      return bare ? inlineHtml(block.text, options) : `<p class="t-read doc-col">${inlineHtml(block.text, options)}</p>`;
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul';
      const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : '';
      const tasks = block.items.some(item => item.task !== null) ? ' md-tasks' : '';
      const items = block.items.map(item => {
        const body = item.blocks.map(child => blockHtml(child, options, block.tight && child.type === 'paragraph')).join(block.tight ? ' ' : '\n');
        if (item.task === null) return `<li>${body}</li>`;
        return `<li class="md-task">${BOXES[item.task]}${body}</li>`;
      });
      return `<${tag} class="t-body${tasks}"${start}>\n${items.join('\n')}\n</${tag}>`;
    }
    case 'table': {
      const style = at => (block.align[at] ? ` style="text-align:${block.align[at]}"` : '');
      const head = block.head.map((cell, at) => `<th${style(at)}>${inlineHtml(cell, options)}</th>`).join('');
      const rows = block.rows.map(row => `<tr>${row.map((cell, at) => `<td${style(at)}>${inlineHtml(cell, options)}</td>`).join('')}</tr>`);
      return `<div class="scrollbox"><table class="doc-tbl">\n<thead><tr>${head}</tr></thead>\n<tbody>\n${rows.join('\n')}\n</tbody></table></div>`;
    }
    case 'code':
      return `<pre class="diagram bf-diagram"><code>${escapeHtml(block.text)}</code></pre>`;
    case 'quote':
      return `<blockquote class="why">\n${blocksHtml(block.blocks, options)}\n</blockquote>`;
    case 'rule':
      return '<hr>';
    default:
      return '';
  }
}

/** A task item's box: empty, ticked or struck, drawn as text and never as a form control. */
const BOXES = {
  open: '<span class="md-box" data-mark="open">☐</span>',
  done: '<span class="md-box ok" data-mark="done">☑</span>',
  struck: '<span class="md-box" data-mark="struck">☒</span>',
};
