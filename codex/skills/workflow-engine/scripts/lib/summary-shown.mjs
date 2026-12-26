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
 * Everything but `specificationFacts`, which reads the specification, is pure
 * over what it is handed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { HEADLINE_MAX, artifactOf, clipWords, firstSentence, oneLine, questionShown } from './items.mjs';
import { readMarkdown } from './markdown.mjs';
import { readSpecification, storyTitle } from './page-shape.mjs';
import { isPlainObject } from './state-read.mjs';

/** The document the count and the stories are read from, by file name. */
const SPECIFICATION = 'spec.md';
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
/**
 * A phrase that plainly states the total: "with 7 requirements", or ", in 7
 * requirements", where the phrase ends there or goes on with "and 3 stories".
 * With anything else after it, as in "with 2 requirements nobody had asked
 * for", the number may count something else, so it is not one.
 */
const TOTAL = new RegExp(`(\\b(?:with|keeps|has|carries|holds|covers)\\s+|,\\s+in\\s+)(\\d+|${NUMBERS.slice(1).join('|')})(\\s+)requirements?(?=\\s*$|[.,;:!?)]|\\s+[—–]\\s|\\s+and\\s+(?:\\d+|${NUMBERS.slice(1).join('|')})\\s+(?:user\\s+)?stor(?:y|ies)\\b)`, 'gi');

const KEY = 'user-story-[a-z0-9]+(?:-[a-z0-9]+)*';
/** A story line that opens with its key, a mark such as "(drafted)" after it or not. */
const STORY_LINE = new RegExp(`^(?:\\*\\*)?\`?(${KEY})\`?(?:\\*\\*)?(?:\\s*\\((?:confirmed|drafted)[^)]*\\))?\\s*(?::|—|–)\\s*(?:\\*\\*\\s*)?(\\S.*)$`);
/** A story's key anywhere else in a text, in code marks or not; never a part of a path or of a longer word. */
const STORY_KEY = new RegExp(`\`${KEY}\`|(?<![\\w/#.-])${KEY}(?![\\w/#-]|\\.\\w)`, 'g');

/** A story line that opens with an id of its own, no prefix before it. */
const ID_LINE = new RegExp(STORY_LINE.source.replace('user-story-', ''));

/**
 * One drafted story as a checkpoint lists it: its name, then its words. A line
 * with no key is itself; one that opens with a bare id is keyed only when it is
 * one of `storyIds`, the specification's own, since any word may open a line.
 */
export function storyShown(line, storyIds = []) {
  const bare = ID_LINE.exec(line);
  const keyed = STORY_LINE.exec(line) ?? (bare && storyIds.includes(bare[1]) ? bare : null);
  return keyed ? `${storyTitle(keyed[1])}: ${named(keyed[2])}` : named(line);
}

/** `text` with each story named in quotes where its key stood. */
function named(text) {
  return text.replace(STORY_KEY, key => `"${storyTitle(key.replaceAll('`', ''))}"`);
}

/**
 * `text` with the total it states for the requirements replaced by `count`,
 * today's. A text stating two is left as it is: which of them is the
 * specification's is not known.
 */
function counted(text, count) {
  if (!count || [...text.matchAll(TOTAL)].length !== 1) return text;
  return text.replace(TOTAL, (whole, lead, number, space) => {
    const digits = /^\d+$/.test(number);
    if ((digits ? Number(number) : NUMBERS.indexOf(number.toLowerCase())) === count) return whole;
    return `${lead}${digits ? count : NUMBERS[count] ?? count}${space}${count === 1 ? 'requirement' : 'requirements'}`;
  });
}

/**
 * What the specification of the run in `runDir` holds now, under the id of
 * each step whose summary names that document: `{<node>: {requirements: 9,
 * storyIds: ['quiet-night']}}`, each key only when the document has any. A
 * later step may add a requirement, and nothing goes back to the summary
 * written before. A step whose document is gone or holds neither is not in it.
 */
export function specificationFacts(doc, runDir) {
  const facts = {};
  const root = path.resolve(runDir);
  for (const [id, entry] of Object.entries(isPlainObject(doc?.node_summaries) ? doc.node_summaries : {})) {
    const files = (Array.isArray(entry?.artifacts) ? entry.artifacts : []).map(artifactOf).map(each => each?.path).filter(each => typeof each === 'string').map(each => each.replaceAll('\\', '/'));
    const file = files.find(each => path.posix.basename(each) === SPECIFICATION);
    if (file === undefined) continue;
    const full = path.resolve(root, file);
    if (!full.startsWith(root + path.sep)) continue;
    try {
      const spec = readSpecification('spec', readMarkdown(fs.readFileSync(full, 'utf8')));
      const requirements = spec.requirements?.rows?.length ?? 0;
      const storyIds = spec.stories.map(story => story.id).filter(each => each !== null);
      if (requirements || storyIds.length) facts[id] = { ...(requirements ? { requirements } : {}), ...(storyIds.length ? { storyIds } : {}) };
    } catch {
      // Unreadable: the summary stands as written.
    }
  }
  return facts;
}

/** A sentence that opens as a proposal: "Proposed: …", "The recommendation is …". */
const PROPOSAL = /^(?:the\s+)?(?:proposed|proposal|recommended|recommendation|suggested|suggestion)\b/i;

/**
 * What a person chose for the choices the step `id` raised, as one sentence a
 * pair, or null while none of them is answered. It never says "you": a driver
 * and the dashboard show it to people who did not choose. `choices` is the run's
 * (`runChoices`). As many whole pairs as `HEADLINE_MAX` holds, the rest counted;
 * a first pair too long for it is cut at a word.
 */
export function chosenAt(choices, id) {
  const pairs = choices.filter(each => each.node === id && each.state === 'answered' && each.answer)
    .map(each => `${questionShown(oneLine(each.question))} ${oneLine(each.answer).replace(/\.$/, '')}.`);
  if (pairs.length === 0) return null;
  const said = shown => `Chosen: ${pairs.slice(0, shown).join(' ')}`;
  const more = shown => (shown === pairs.length ? '' : ` And ${pairs.length - shown} more ${pairs.length - shown === 1 ? 'choice' : 'choices'}.`);
  for (let shown = pairs.length; shown > 0; shown -= 1) if ((said(shown) + more(shown)).length <= HEADLINE_MAX) return said(shown) + more(shown);
  return clipWords(said(1), HEADLINE_MAX - more(1).length) + more(1);
}

/** `text` without the sentences that open as a proposal, the rest spaced as written; itself when it holds none. */
function withoutProposals(text) {
  let kept = '';
  let rest = text;
  while (rest.trim() !== '') {
    const lead = rest.slice(0, rest.length - rest.trimStart().length);
    const sentence = firstSentence(rest.trimStart());
    if (!PROPOSAL.test(sentence)) kept += lead + sentence;
    rest = rest.slice(lead.length + sentence.length);
  }
  return kept === text.trimEnd() ? text : kept.trim();
}

/**
 * `entry` once its step's choices are answered: a headline that opens as a
 * proposal says what was chosen, `chosen`, and such sentences leave the
 * summary. A step with no headline is headed by its summary's first sentence,
 * so there that sentence decides. An entry with no proposal is itself.
 */
function settledBy(entry, chosen) {
  const summary = typeof entry.summary === 'string' ? entry.summary : '';
  const headline = typeof entry.headline === 'string' && entry.headline.trim() !== '' ? entry.headline.trim() : null;
  const shown = { ...entry };
  if (PROPOSAL.test(headline ?? firstSentence(summary.trim()))) shown.headline = chosen;
  const kept = withoutProposals(summary);
  if (kept !== summary) shown.summary = kept === '' ? chosen : kept;
  return shown;
}

/**
 * A summary entry, `{headline, summary, stories?}` and any other key, as a
 * person reads it. `requirements` and `storyIds` are its step's
 * (`specificationFacts`),
 * `chosen` what a person answered to the choices it raised (`chosenAt`).
 */
export function summaryShown(recorded, { requirements = null, storyIds = [], chosen = null } = {}) {
  const entry = chosen === null ? recorded : settledBy(recorded, chosen);
  const shown = { ...entry };
  for (const field of ['headline', 'summary']) if (typeof entry[field] === 'string') shown[field] = counted(named(entry[field]), requirements);
  if (Array.isArray(entry.stories)) shown.stories = entry.stories.map(story => (typeof story === 'string' ? storyShown(story, storyIds) : story));
  return shown;
}
