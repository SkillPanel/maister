/**
 * Assembling a version's screens from the pieces a turn hands over, and
 * reading a published page back into those pieces.
 *
 * An html sketch is drawn as one version stylesheet, `style.css`, and one
 * markup file per screen. Each page inlines only the rules its screen can
 * use: the stylesheet is read into a rule model, and a rule is dropped only
 * when every selector of its list names a class or id the page does not hold.
 * Parsing and filtering err toward keeping a rule, never toward losing one.
 *
 * The rule model. Comments are removed; strings, parentheses and brackets are
 * respected. Top-level items are style rules, statement at-rules (`@import`,
 * `@charset`, `@namespace`, `@layer a, b;`) kept as written, conditional
 * groups (`@media`, `@container`, `@supports`) whose children are read the
 * same way, and every other block at-rule (`@font-face`, `@keyframes`,
 * `@page`, a `@layer` block, an unknown one) kept whole. Unbalanced text is
 * kept as one trailing item.
 *
 * Keys. A style rule's key is its selector list with whitespace collapsed,
 * preceded by the preludes of the conditional groups around it. A block
 * at-rule is keyed by its prelude, but `@font-face` by its whole text, so two
 * fonts are never one; a statement at-rule is keyed by its whole text. Merge,
 * drift and override all use these keys.
 *
 * Page read-back works on the frame `renderPage` writes inside the template's
 * container: `<main id="mockup-container"><style>{css}</style>\n<div
 * id="mockup-content">{html}</div></main>`. The styles are the text after the
 * container's opening and its `<style>` up to the first `</style>`; the markup
 * is the text after the next `\n<div id="mockup-content">` up to the last
 * `</div></main>`; a `\r` before that line break is passed over, since a page
 * checked out with Windows line endings carries one. A page without that
 * frame reads as none, so a caller can say which page it could not read
 * rather than carry a screen forward blank.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

const STYLES_OPEN = '<main id="mockup-container"><style>';
const STYLES_CLOSE = '</style>';
const CONTENT_OPEN = '\n<div id="mockup-content">';
const CONTENT_CLOSE = '</div></main>';

/** The ids the page template itself uses: never a screen's own, always present on a page. */
export const TEMPLATE_IDS = Object.freeze(['still', 'mockup-container', 'mockup-content']);
/** The body class of a phone screen's page. */
const PHONE_CLASS = 'phone';

/** The conditional group rules, whose children are filtered one by one. */
const GROUPS = new Set(['media', 'container', 'supports']);
/** The statement at-rules a browser reads only ahead of every other rule. */
const HOISTED = new Set(['import', 'charset', 'namespace']);

/** A published page's `{css, html}`, as `renderPage` drew them; null for a page not in that frame. */
export function readPage(text) {
  if (typeof text !== 'string') return null;
  const open = text.indexOf(STYLES_OPEN);
  if (open === -1) return null;
  const cssStart = open + STYLES_OPEN.length;
  const cssEnd = text.indexOf(STYLES_CLOSE, cssStart);
  if (cssEnd === -1) return null;
  const afterStyles = cssEnd + STYLES_CLOSE.length + (text[cssEnd + STYLES_CLOSE.length] === '\r' ? 1 : 0);
  if (!text.startsWith(CONTENT_OPEN, afterStyles)) return null;
  const htmlStart = afterStyles + CONTENT_OPEN.length;
  const htmlEnd = text.lastIndexOf(CONTENT_CLOSE);
  if (htmlEnd < htmlStart) return null;
  return { css: text.slice(cssStart, cssEnd), html: text.slice(htmlStart, htmlEnd) };
}

// ---------------------------------------------------------------- the rule model

const collapse = text => text.replace(/\s+/g, ' ').trim();

/** The text with every comment removed; a comment left open runs to the end, as a browser reads it. */
function stripComments(text) {
  let out = '';
  let at = 0;
  while (at < text.length) {
    const char = text[at];
    if (char === '"' || char === '\'') {
      const end = stringEnd(text, at);
      out += text.slice(at, end);
      at = end;
    } else if (char === '/' && text[at + 1] === '*') {
      const close = text.indexOf('*/', at + 2);
      at = close === -1 ? text.length : close + 2;
    } else {
      out += char;
      at += 1;
    }
  }
  return out;
}

/** The index just past the string opening at `at` (its closing quote, or the end). */
function stringEnd(text, at) {
  const quote = text[at];
  let i = at + 1;
  while (i < text.length) {
    if (text[i] === '\\') i += 2;
    else if (text[i] === quote) return i + 1;
    else i += 1;
  }
  return text.length;
}

/**
 * The index of the first of `stops` at depth zero from `at`, outside strings,
 * parentheses and brackets; -1 when none.
 */
function scanTo(text, at, stops) {
  let depth = 0;
  for (let i = at; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"' || char === '\'') {
      i = stringEnd(text, i) - 1;
    } else if (char === '\\') {
      i += 1;
    } else if (char === '(' || char === '[') {
      depth += 1;
    } else if ((char === ')' || char === ']') && depth > 0) {
      depth -= 1;
    } else if (depth === 0 && stops.includes(char)) {
      return i;
    }
  }
  return -1;
}

/** The index of the `}` closing the block opened at `open`, outside strings; -1 when it never closes. */
function blockEnd(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"' || char === '\'') {
      i = stringEnd(text, i) - 1;
    } else if (char === '\\') {
      i += 1;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** The items of a style text, comments removed. */
export function parseStyles(text) {
  return parseItems(stripComments(String(text ?? '')));
}

function parseItems(text) {
  const items = [];
  let at = 0;
  while (at < text.length) {
    while (at < text.length && /\s/.test(text[at])) at += 1;
    if (at >= text.length) break;
    const rest = () => {
      items.push({ kind: 'rest', text: text.slice(at).trim() });
      at = text.length;
    };
    if (text[at] === '@') {
      const name = /^@([-\w]+)/.exec(text.slice(at))?.[1]?.toLowerCase() ?? '';
      const stop = scanTo(text, at, [';', '{', '}']);
      if (stop === -1 || text[stop] === '}') {
        rest();
        break;
      }
      if (text[stop] === ';') {
        items.push({ kind: 'statement', name, text: text.slice(at, stop + 1).trim() });
        at = stop + 1;
        continue;
      }
      const end = blockEnd(text, stop);
      if (end === -1) {
        rest();
        break;
      }
      const prelude = collapse(text.slice(at, stop));
      const whole = text.slice(at, end + 1).trim();
      if (GROUPS.has(name)) {
        const children = parseItems(text.slice(stop + 1, end));
        items.push({ kind: 'group', name, prelude, children, parsed: children, text: whole });
      }
      else {
        items.push({ kind: 'block', name, prelude, text: whole });
      }
      at = end + 1;
      continue;
    }
    const open = scanTo(text, at, ['{', '}', ';']);
    if (open === -1 || text[open] !== '{') {
      rest();
      break;
    }
    const end = blockEnd(text, open);
    if (end === -1) {
      rest();
      break;
    }
    items.push({ kind: 'rule', selector: collapse(text.slice(at, open)), text: text.slice(at, end + 1).trim() });
    at = end + 1;
  }
  return items;
}

/** The text of one item; a group whose children changed is written again from its prelude. */
function itemText(item) {
  if (item.kind !== 'group' || item.children === item.parsed) return item.text;
  return `${item.prelude} {\n${item.children.map(itemText).join('\n')}\n}`;
}

const serialize = items => items.map(itemText).join('\n');

/** An item's key within its own level: a group by its prelude, so two of the same prelude are one. */
function levelKey(item) {
  if (item.kind === 'rule') return `rule ${item.selector}`;
  if (item.kind === 'group') return `group ${item.prelude}`;
  if (item.kind === 'block') return item.name === 'font-face' ? `block ${collapse(item.text)}` : `block ${item.prelude}`;
  return `${item.kind} ${collapse(item.text)}`;
}

const hoisted = item => item.kind === 'statement' && HOISTED.has(item.name);

/** `items` with every `@import`, `@charset` and `@namespace` moved ahead of the rest, each in its order. */
const hoist = items => [...items.filter(hoisted), ...items.filter(item => !hoisted(item))];

/** One item per key, the longest text, at the key's first place; groups of one prelude combined. */
function mergeItems(lists) {
  const order = [];
  const byKey = new Map();
  for (const items of lists) {
    for (const item of items) {
      const key = levelKey(item);
      const held = byKey.get(key);
      if (held === undefined) {
        order.push(key);
        byKey.set(key, item.kind === 'group' ? { item, parts: [item.children] } : { item });
      } else if (item.kind === 'group') {
        held.parts.push(item.children);
      } else if (item.text.length > held.item.text.length) {
        held.item = item;
      }
    }
  }
  return order.map(key => {
    const { item, parts } = byKey.get(key);
    if (item.kind !== 'group' || parts.length === 1) return item;
    return { ...item, children: mergeItems(parts), parsed: null };
  });
}

/**
 * Several style texts merged by selector: one item per key, the longest text,
 * at the key's first-seen place, conditional groups of one prelude combined
 * and their children merged alike, and every `@import`, `@charset` and
 * `@namespace` ahead of the rest. The stylesheet seed and the drift baseline.
 */
export function mergeStyles(texts) {
  return serialize(hoist(mergeItems(texts.map(parseStyles))));
}

/**
 * Style texts joined in order by a newline: the version stylesheet,
 * `style.css` and then each group's additions. An `@import`, `@charset` or
 * `@namespace` that would follow another item is moved ahead of every other
 * item; the texts are otherwise joined as written.
 */
export function joinStyles(texts) {
  const present = texts.filter(each => typeof each === 'string' && each.trim() !== '');
  const items = present.flatMap(parseStyles);
  const firstOther = items.findIndex(item => !hoisted(item));
  const late = firstOther !== -1 && items.slice(firstOther).some(hoisted);
  return late ? serialize(hoist(items)) : present.join('\n');
}

// ---------------------------------------------------------------- names and the filter

const IDENT_CHAR = /[-\w\u0080-￿]/;

/** A CSS identifier starting at `at` (escapes included), as `{name, end}`; null when none starts there. */
function readIdent(text, at) {
  let i = at;
  let name = '';
  while (i < text.length) {
    const char = text[i];
    if (char === '\\') {
      const hex = /^[0-9a-fA-F]{1,6}\s?/.exec(text.slice(i + 1));
      if (hex) {
        name += String.fromCodePoint(Math.min(parseInt(hex[0].trim(), 16) || 0xfffd, 0x10ffff));
        i += 1 + hex[0].length;
      } else if (i + 1 < text.length) {
        name += text[i + 1];
        i += 2;
      } else {
        i += 1;
      }
    } else if (IDENT_CHAR.test(char)) {
      name += char;
      i += 1;
    } else {
      break;
    }
  }
  return name === '' ? null : { name, end: i };
}

/** The selectors of a selector list, split at its top-level commas. */
function selectorsOf(list) {
  const out = [];
  let at = 0;
  for (;;) {
    const comma = scanTo(list, at, [',']);
    out.push(list.slice(at, comma === -1 ? list.length : comma).trim());
    if (comma === -1) return out.filter(each => each !== '');
    at = comma + 1;
  }
}

/**
 * The class and id names one selector writes, unescaped, outside attribute
 * brackets, strings and the parentheses of any functional pseudo-class
 * (`:not()`, `:is()`, `:where()`, `:has()` and the like).
 */
export function selectorNames(selector) {
  const names = [];
  let i = 0;
  while (i < selector.length) {
    const char = selector[i];
    if (char === '"' || char === '\'') {
      i = stringEnd(selector, i);
    } else if (char === '\\') {
      i += 2;
    } else if (char === '[' || char === '(') {
      const close = char === '[' ? ']' : ')';
      let depth = 0;
      let j = i;
      for (; j < selector.length; j += 1) {
        const at = selector[j];
        if (at === '"' || at === '\'') j = stringEnd(selector, j) - 1;
        else if (at === '\\') j += 1;
        else if (at === char) depth += 1;
        else if (at === close) {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      i = j + 1;
    } else if (char === '.' || char === '#') {
      const ident = readIdent(selector, i + 1);
      if (ident === null) {
        i += 1;
      } else {
        names.push(ident.name);
        i = ident.end;
      }
    } else {
      i += 1;
    }
  }
  return names;
}

/**
 * The class and id names a screen's markup holds: every `class` value split
 * on whitespace and every `id`, quoted either way or unquoted, with the
 * template's own ids, and `phone` for a phone screen's page.
 */
export function markupNames(html, { phone = false } = {}) {
  const names = new Set(TEMPLATE_IDS);
  if (phone) names.add(PHONE_CLASS);
  for (const match of String(html ?? '').matchAll(/(?:^|[\s"'/])(class|id)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    for (const name of value.split(/\s+/)) if (name !== '') names.add(name);
  }
  return names;
}

/** Whether a rule of this selector list can apply on a page holding `names`. */
export function selectorKept(list, names) {
  return selectorsOf(list).some(selector => {
    const written = selectorNames(selector);
    return written.length === 0 || written.some(name => names.has(name));
  });
}

function filterItems(items, names) {
  const kept = [];
  for (const item of items) {
    if (item.kind === 'rule') {
      if (selectorKept(item.selector, names)) kept.push(item);
    } else if (item.kind === 'group') {
      const children = filterItems(item.children, names);
      if (children.length === 0) continue;
      const same = children.length === item.children.length && children.every((child, at) => child === item.children[at]);
      kept.push(same ? item : { ...item, children, parsed: null });
    } else {
      kept.push(item);
    }
  }
  return kept;
}

/**
 * The rules of `css` a page holding `names` can use: a style rule is dropped
 * only when every selector of its list names a class or id and none of them is
 * in `names`; a conditional group is filtered inside and dropped when nothing
 * is left; every other item is kept, in order, as written.
 */
export function filterStyles(css, names) {
  return serialize(filterItems(parseStyles(css), names));
}

// ---------------------------------------------------------------- drift and override

/**
 * A stylesheet as `key -> {text, selector}`: each style rule under the
 * preludes of its groups, each other item at its own key. A key written twice
 * holds both texts, so a redefinition reads as a change.
 */
function keyed(css) {
  const out = new Map();
  const walk = (items, preludes) => {
    for (const item of items) {
      if (item.kind === 'group') {
        walk(item.children, [...preludes, item.prelude]);
        continue;
      }
      const own = item.kind === 'rule' ? item.selector : levelKey(item).replace(/^[a-z]+ /, '');
      const key = [...preludes, own].join(' ');
      const text = collapse(item.text);
      const held = out.get(key);
      out.set(key, held ? { ...held, text: `${held.text}\n${text}` } : { text, selector: item.kind === 'rule' ? item.selector : null, preludes });
    }
  };
  walk(parseStyles(css), []);
  return out;
}

/**
 * The keys that differ between two stylesheets: added, removed, or changed
 * (their collapsed text differs), each as `{key, change, selector}`, where
 * `selector` is the style rule's selector list and null for any other item.
 */
export function styleDrift(before, after) {
  const was = keyed(before);
  const now = keyed(after);
  const out = [];
  for (const [key, entry] of now) {
    if (!was.has(key)) out.push({ key, change: 'added', selector: entry.selector });
    else if (was.get(key).text !== entry.text) out.push({ key, change: 'changed', selector: entry.selector });
  }
  for (const [key, entry] of was) if (!now.has(key)) out.push({ key, change: 'removed', selector: entry.selector });
  return out;
}

/**
 * A carried screen's styles under a new version stylesheet, `{css, restyled}`:
 * the rules of `stylesheet` a page holding `names` can use, every rule the
 * screen had that the stylesheet no longer defines kept as it was. A screen no
 * rule of the stylesheet adds to or changes keeps `css` exactly, and is not
 * restyled; a removal alone restyles nothing, and is the preview's
 * `stylesheet-drift` to settle.
 */
export function restyle(css, stylesheet, names) {
  const next = filterStyles(stylesheet, names);
  const drift = styleDrift(css, next);
  if (!drift.some(each => each.change !== 'removed')) return { css, restyled: false };
  const was = keyed(css);
  const kept = drift.filter(each => each.change === 'removed').map(each => {
    const { text, preludes } = was.get(each.key);
    return preludes.reduceRight((inner, prelude) => `${prelude} { ${inner} }`, text);
  });
  return { css: kept.length ? joinStyles([next, ...kept]) : next, restyled: true };
}

/** Whether a page holding `names` uses a drifted key: the filter keeps its item there. */
export const usesKey = (drift, names) => drift.selector === null || selectorKept(drift.selector, names);

/** The keys of a group's additions that the version stylesheet already defines. */
export function overrideKeys(stylesheet, additions) {
  const defined = keyed(stylesheet);
  return [...keyed(additions).keys()].filter(key => defined.has(key));
}

// ---------------------------------------------------------------- markup checks

const WHOLE_DOCUMENT = /<(!doctype|html|head|body)(?=[\s/>])/i;
const STYLE_TAG = /<style(?=[\s/>])/i;

/**
 * Why a screen's markup cannot go into a page, or null when it can: a whole
 * document, a `<style>` element (styles go into the stylesheet), or one of the
 * template's own ids. A tag opener is `<` and the name followed by
 * whitespace, `/` or `>`, so `<header>` is never a `<head`.
 */
export function markupProblem(html) {
  const text = String(html ?? '');
  const whole = WHOLE_DOCUMENT.exec(text);
  if (whole) return `it is a whole document (it holds a <${whole[1]} tag), where a screen's markup is its content alone`;
  if (STYLE_TAG.test(text)) return 'it holds a <style> element, where a screen\'s styles go into the version stylesheet';
  for (const match of text.matchAll(/(?:^|[\s"'/])id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi)) {
    const value = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (TEMPLATE_IDS.includes(value)) return `it uses the id "${value}", which the page template keeps for itself`;
  }
  return null;
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TAG_NAME = /[A-Za-z][^\s/>]*/y;

/** The start tag at `at` (which holds `<`): `{name, end, selfClosed, text}`, or null when none opens there or it never ends. */
function startTagAt(html, at) {
  TAG_NAME.lastIndex = at + 1;
  const found = TAG_NAME.exec(html);
  if (found === null) return null;
  let quote = null;
  for (let at2 = TAG_NAME.lastIndex; at2 < html.length; at2++) {
    const char = html[at2];
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      const text = html.slice(at, at2 + 1);
      return { name: found[0].toLowerCase(), end: at2 + 1, selfClosed: html[at2 - 1] === '/', text };
    }
  }
  return null;
}

/** Whether a start tag's text carries `data-region` with the value `name`, as an attribute and not inside another value. */
function carriesRegion(tag, name) {
  const body = tag.text.slice(1 + tag.name.length, -1);
  const attribute = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of body.matchAll(attribute)) {
    if (match[1].toLowerCase() === 'data-region' && (match[2] ?? match[3] ?? match[4]) === name) return true;
  }
  return false;
}

/** The index just past a comment or a script element opening at `at`, or `at` when neither does. */
function skipOpaque(html, at) {
  if (html.startsWith('<!--', at)) {
    const close = html.indexOf('-->', at + 4);
    return close === -1 ? html.length : close + 3;
  }
  const tag = /^<script(?=[\s/>])/i.test(html.slice(at, at + 8)) ? startTagAt(html, at) : null;
  if (tag === null || tag.selfClosed) return at;
  const close = /<\/script(?=[\s/>])/gi;
  close.lastIndex = tag.end;
  const found = close.exec(html);
  if (found === null) return html.length;
  const end = html.indexOf('>', found.index);
  return end === -1 ? html.length : end + 1;
}

/**
 * Replaces the one element of `html` that carries `data-region="<name>"` with
 * `replacement`, removing it when that is empty. A start tag is `<`, a tag
 * name and then whitespace, `/` or `>`, ending at the first `>` outside a
 * quoted value; names compare without case. A void or self-closed element is
 * itself alone; any other runs to the close that brings the count of its own
 * name back to zero, each nested start tag read to its end so a `<` in a quoted
 * value opens nothing, comments and `<script>` contents skipped. Gives `{html}`,
 * or `{problem}`: `not-found`, `not-closable` or `two`.
 */
export function replaceRegion(html, name, replacement) {
  const text = String(html ?? '');
  const carriers = [];
  for (let at = text.indexOf('<'); at !== -1; at = text.indexOf('<', at + 1)) {
    const skipped = skipOpaque(text, at);
    if (skipped !== at) {
      at = skipped - 1;
      continue;
    }
    const tag = startTagAt(text, at);
    if (tag !== null && carriesRegion(tag, name)) carriers.push({ at, tag });
  }
  if (carriers.length === 0) return { problem: 'not-found' };
  if (carriers.length > 1) return { problem: 'two' };
  const { at, tag } = carriers[0];
  let end = tag.end;
  if (!tag.selfClosed && !VOID_TAGS.has(tag.name)) {
    let depth = 1;
    let cursor = tag.end;
    while (depth > 0) {
      const open = text.indexOf('<', cursor);
      if (open === -1) return { problem: 'not-closable' };
      const skipped = skipOpaque(text, open);
      if (skipped !== open) {
        cursor = skipped;
        continue;
      }
      const closing = text[open + 1] === '/';
      if (closing) {
        const after = open + 2 + tag.name.length;
        const named = text.slice(open + 2, after).toLowerCase() === tag.name && /[\s/>]/.test(text[after] ?? '');
        const stop = text.indexOf('>', open);
        if (named) depth -= 1;
        cursor = stop === -1 ? text.length : stop + 1;
        if (depth === 0) end = cursor;
        continue;
      }
      const probe = startTagAt(text, open);
      if (probe !== null && probe.name === tag.name && !probe.selfClosed) depth += 1;
      cursor = probe === null ? open + 1 : probe.end;
    }
  }
  return { html: text.slice(0, at) + replacement + text.slice(end) };
}
