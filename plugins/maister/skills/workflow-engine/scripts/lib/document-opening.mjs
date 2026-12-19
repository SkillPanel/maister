/**
 * The pure reader of a document's opening and of what it leaves open.
 *
 * `readDocument(text)` takes a markdown document and returns
 *   {tldr, first, leftOut, choices, malformed, items}
 * where
 *   `tldr`      the text under the second-level `TL;DR` heading, lines joined by
 *               a newline, or null when the document has no such section;
 *   `first`     the first sentence of the first paragraph or list item under it,
 *               folded to one line, markup kept; a `Left out:` line is never it;
 *   `leftOut`   the words of the first `Left out:` line, without its label;
 *   `choices`   the items under `Open Questions / Risks` marked as a choice and
 *               well formed, each `{text, tag, question, ways, choice}`;
 *   `malformed` those marked but not well formed, each `{text, tag, reason}`;
 *   `items`     every other item, each `{text, first}`.
 *
 * It reads nothing from a disk and changes nothing: the check on a document, the
 * lift of a marked choice into the record and a driver's request all ask it, so
 * they read one document one way. A heading inside a code block is no heading.
 */

import { choiceName, firstSentence, markedChoice, oneLine } from './items.mjs';
import { readMarkdown } from './markdown.mjs';
import { sameHeading, sectionsOf } from './page.mjs';

const LEFT_OUT = /^\s*(?:\*\*|__)?Left out:(?:\*\*|__)?\s*/i;

/** The paragraph-like units of `blocks`, each one's lines: a paragraph, a list item's text, a quote's paragraphs. */
function unitsOf(blocks) {
  const units = [];
  for (const block of blocks) {
    if (block.type === 'paragraph') units.push(block.text.split('\n'));
    else if (block.type === 'list') {
      for (const item of block.items) {
        const own = item.blocks.find(each => each.type === 'paragraph');
        if (own) units.push(own.text.split('\n'));
      }
    } else if (block.type === 'quote') units.push(...unitsOf(block.blocks));
  }
  return units;
}

/** The TL;DR section's opening: its text, first sentence and left-out line. */
function openingOf(sections) {
  const section = sections.find(each => each.heading.level === 2 && sameHeading(each.heading.text, 'TL;DR'));
  if (!section) return { tldr: null, first: null, leftOut: null };
  let first = null;
  let leftOut = null;
  const kept = [];
  for (const lines of unitsOf(section.blocks)) {
    const body = [];
    for (const line of lines) {
      if (LEFT_OUT.test(line)) {
        if (leftOut === null) leftOut = oneLine(line.replace(LEFT_OUT, ''));
      } else body.push(line);
    }
    if (body.length === 0) continue;
    kept.push(...body);
    if (first === null) first = firstSentence(oneLine(body.join(' ')));
  }
  return { tldr: kept.join('\n'), first: first === '' ? null : first, leftOut: leftOut === '' ? null : leftOut };
}

/** What a document's open items hold, sorted into marked choices, malformed ones and the rest. */
function openItemsOf(sections) {
  const choices = [];
  const malformed = [];
  const items = [];
  const section = sections.find(each => sameHeading(each.heading.text, 'Open Questions / Risks'));
  if (!section) return { choices, malformed, items };
  for (const block of section.blocks) {
    if (block.type !== 'list') continue;
    for (const item of block.items) {
      const text = oneLine(item.blocks.filter(each => each.type === 'paragraph').map(each => each.text).join(' '));
      if (text === '') continue;
      const marked = markedChoice(text);
      if (marked === null) items.push({ text, first: firstSentence(text) });
      else if (marked.malformed) malformed.push({ text, tag: marked.tag, reason: marked.malformed });
      else choices.push({ text, tag: marked.tag, question: marked.question, ways: marked.ways, choice: choiceName(marked.question) });
    }
  }
  return { choices, malformed, items };
}

export function readDocument(text) {
  const { sections } = sectionsOf(readMarkdown(text));
  return { ...openingOf(sections), ...openItemsOf(sections) };
}
