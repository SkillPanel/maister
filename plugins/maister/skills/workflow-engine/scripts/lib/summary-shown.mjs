/**
 * A step's recorded summary in the words a person reads.
 *
 * `node_summaries.<node>` is written when a step closes and stays as written:
 * later steps and the session read it, story keys included. A checkpoint and
 * the dashboard show it to a person, who knows a story by its name. This module
 * is the one place that turns the record into that text, so the two never
 * disagree; `prior-context` prints the record itself.
 *
 * Only `headline`, `summary` and `stories` are turned. Decisions, risks and
 * fixes are matched with one another by their words, so they stay as recorded.
 *
 * Everything here is pure over what it is handed.
 */

import { storyTitle } from './page-shape.mjs';

const KEY = 'user-story-[a-z0-9]+(?:-[a-z0-9]+)*';
/** A story line that opens with its key, a mark such as "(drafted)" after it or not. */
const STORY_LINE = new RegExp(`^(?:\\*\\*)?\`?(${KEY})\`?(?:\\*\\*)?(?:\\s*\\((?:confirmed|drafted)[^)]*\\))?\\s*(?::|—|–)\\s*(?:\\*\\*\\s*)?(\\S.*)$`);
/** A story's key anywhere else in a text, in code marks or not; never a part of a path or of a longer word. */
const STORY_KEY = new RegExp(`\`${KEY}\`|(?<![\\w/#.-])${KEY}(?![\\w/#-]|\\.\\w)`, 'g');

/** One drafted story as a checkpoint lists it: its name, then its words. A line with no key is itself. */
export function storyShown(line) {
  const keyed = STORY_LINE.exec(line);
  return keyed ? `${storyTitle(keyed[1])}: ${named(keyed[2])}` : named(line);
}

/** `text` with each story named in quotes where its key stood. */
function named(text) {
  return text.replace(STORY_KEY, key => `"${storyTitle(key.replaceAll('`', ''))}"`);
}

/** A summary entry, `{headline, summary, stories?}` and any other key, as a person reads it. */
export function summaryShown(entry) {
  const shown = { ...entry };
  for (const field of ['headline', 'summary']) if (typeof entry[field] === 'string') shown[field] = named(entry[field]);
  if (Array.isArray(entry.stories)) shown.stories = entry.stories.map(story => (typeof story === 'string' ? storyShown(story) : story));
  return shown;
}
