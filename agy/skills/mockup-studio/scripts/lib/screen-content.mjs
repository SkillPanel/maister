/**
 * A screen's content: what a person reads on it, apart from how it is marked
 * up or styled.
 *
 * The content is the screen's visible text with the values of its `alt`,
 * `placeholder`, `value`, `aria-label` and `title` attributes, in the order
 * the markup holds them, whitespace collapsed to one space and trimmed. Tags,
 * the bodies of `<style>` and `<script>` elements, comments, every other
 * attribute (classes and inline styles among them) and the shape of the
 * whitespace are left out. Every tag stands for a space, so two words never
 * run together where an element ends. The common character references are
 * decoded — `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`, `&apos;`, `&nbsp;`
 * and the numeric ones — in one pass, so `&amp;lt;` reads `&lt;`.
 *
 * A clickable version's screens are rendered by its prototype, so their
 * markup never matches the drawn screens they make clickable byte for byte;
 * two screens with the same content and title show the person the same thing.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

const CONTENT_ATTRIBUTES = new Set(['alt', 'placeholder', 'value', 'aria-label', 'title']);
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const RAW_ELEMENT = /<(style|script)\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const TAG = /<\/?[a-zA-Z][^\s/>]*((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTRIBUTE = /([^\s"'=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
const REFERENCE = /&(#[0-9]+|#[xX][0-9a-fA-F]+|amp|lt|gt|quot|apos|nbsp);/g;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** `text` with its common character references decoded, in one pass. */
function decode(text) {
  return text.replace(REFERENCE, (whole, name) => {
    if (name[0] !== '#') return NAMED[name];
    const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** The values of a tag's content attributes, each with a space around it. */
function attributeText(attributes) {
  let said = ' ';
  for (const [, name, double, single, bare] of attributes.matchAll(ATTRIBUTE)) {
    if (CONTENT_ATTRIBUTES.has(name.toLowerCase())) said += `${decode(double ?? single ?? bare)} `;
  }
  return said;
}

/** The content of a screen's markup `html`, as one line: see the module comment. */
export function screenContent(html) {
  const text = String(html ?? '')
    .replace(COMMENT, ' ')
    .replace(RAW_ELEMENT, ' ')
    .replace(TAG, (whole, attributes) => (whole[1] === '/' ? ' ' : attributeText(attributes)));
  return decode(text).replace(/\s+/g, ' ').trim();
}
