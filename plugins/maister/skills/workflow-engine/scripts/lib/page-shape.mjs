/**
 * The shape check: how a document departs from the fixed shape its kind is
 * written in.
 *
 * `shapeOf(kind, blocks)` takes a document's kind (`spec`, `feature-spec`,
 * `design-decisions`, `implementation-plan`, or `document` for any other) and
 * its blocks as `readMarkdown` returns them, and returns each departure as
 * `{heading, expected}`: the heading the departure is under and what was
 * expected there, the words `draw-pages` prints after "expected" and a page
 * prints after "this view needs". It is pure, reads no file and changes
 * nothing; a departure never refuses and never stops a run.
 *
 * No kind has a rule yet, so every document departs from nothing.
 */

/** The kinds a document's file name gives it. */
export const SHAPE_KINDS = Object.freeze(['spec', 'feature-spec', 'design-decisions', 'implementation-plan', 'document']);

/** The departures of `blocks` from the shape of `kind`, as `{heading, expected}`. */
export function shapeOf(kind, blocks) {
  void kind;
  void blocks;
  return [];
}
