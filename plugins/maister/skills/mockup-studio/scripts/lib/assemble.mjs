/**
 * Assembling a version's screens from the pieces a turn hands over, and
 * reading a published page back into those pieces.
 *
 * Page read-back works on the frame `renderPage` writes inside the template's
 * container: `<main id="mockup-container"><style>{css}</style>\n<div
 * id="mockup-content">{html}</div></main>`. The styles are the text after the
 * container's opening and its `<style>` up to the first `</style>`; the markup
 * is the text after the next `\n<div id="mockup-content">` up to the last
 * `</div></main>`. A page without that frame reads as none, so a caller can
 * say which page it could not read rather than carry a screen forward blank.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

const STYLES_OPEN = '<main id="mockup-container"><style>';
const STYLES_CLOSE = '</style>';
const CONTENT_OPEN = '\n<div id="mockup-content">';
const CONTENT_CLOSE = '</div></main>';

/** A published page's `{css, html}`, as `renderPage` drew them; null for a page not in that frame. */
export function readPage(text) {
  if (typeof text !== 'string') return null;
  const open = text.indexOf(STYLES_OPEN);
  if (open === -1) return null;
  const cssStart = open + STYLES_OPEN.length;
  const cssEnd = text.indexOf(STYLES_CLOSE, cssStart);
  if (cssEnd === -1) return null;
  const afterStyles = cssEnd + STYLES_CLOSE.length;
  if (!text.startsWith(CONTENT_OPEN, afterStyles)) return null;
  const htmlStart = afterStyles + CONTENT_OPEN.length;
  const htmlEnd = text.lastIndexOf(CONTENT_CLOSE);
  if (htmlEnd < htmlStart) return null;
  return { css: text.slice(cssStart, cssEnd), html: text.slice(htmlStart, htmlEnd) };
}
