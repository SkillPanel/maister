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
import { HEADLINE_MAX, artifactOf, choiceKey, clipWords, firstSentence, oneLine, questionShown, riskOf } from './items.mjs';
import { asShown } from './point-record.mjs';
import { readMarkdown } from './markdown.mjs';
import { readSpecification, storyTitle } from './page-shape.mjs';
import { isPlainObject } from './state-read.mjs';

/** The document the count and the stories are read from, by file name. */
const SPECIFICATION = 'spec.md';
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const ANY_NUMBER = `\\d+|${NUMBERS.slice(1).join('|')}`;
/** What tells that a number before it counted only some of the requirements: "the other 5", "the first 4", "The rest have none", in the same sentence or the next. */
const SOME_ONLY = `(?![^.!?]*(?:[.!?]\\s+[^.!?]*)?\\b(?:others?|rest|remaining|${ANY_NUMBER})\\b)`;
/** "and no change to the export", with nothing after it that speaks of other requirements. */
const NO_CHANGE = `\\s+and\\s+no\\s+(?:[\\w-]+\\s+){0,2}?changes?\\b${SOME_ONLY}`;
/**
 * A phrase that plainly states the total: "with 7 requirements", or ", in 7
 * requirements", where the phrase ends there or goes on with "and 3 stories"
 * or "and no change to …". Of "; 6 requirements with tests" it is one only
 * where the sentence ends. Neither is one where the text goes on about other
 * requirements or gives another number (`SOME_ONLY`).
 * With anything else after it, as in "with 2 requirements nobody had asked
 * for", the number may count something else, so it is not one.
 */
const TOTAL = new RegExp(`(\\b(?:with|keeps|has|carries|holds|covers)\\s+|,\\s+in\\s+)(\\d+|${NUMBERS.slice(1).join('|')})(\\s+)requirements?(?=\\s*$|[.,;:!?)]|\\s+[—–]\\s|\\s+and\\s+(?:\\d+|${NUMBERS.slice(1).join('|')})\\s+(?:user\\s+)?stor(?:y|ies)\\b|${NO_CHANGE})|(;\\s+)(\\d+|${NUMBERS.slice(1).join('|')})(\\s+)requirements?(?=\\s+with\\s+tests\\s*(?:$|[.!?](?:\\s|$))${SOME_ONLY})`, 'gi');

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
  return text.replace(TOTAL, (whole, ...parts) => {
    const [lead, number, space] = parts[0] === undefined ? parts.slice(3, 6) : parts;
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
  return chosenOf(choices.filter(each => each.node === id));
}

/** `chosenAt` for these `choices`, whichever step raised them. */
function chosenOf(choices) {
  const pairs = choices.filter(each => each.state === 'answered' && each.answer)
    .map(each => `${questionShown(oneLine(each.question))} ${oneLine(each.answer).replace(/\.$/, '')}.`);
  if (pairs.length === 0) return null;
  const said = shown => `Chosen: ${pairs.slice(0, shown).join(' ')}`;
  const more = shown => (shown === pairs.length ? '' : ` And ${pairs.length - shown} more ${pairs.length - shown === 1 ? 'choice' : 'choices'}.`);
  for (let shown = pairs.length; shown > 0; shown -= 1) if ((said(shown) + more(shown)).length <= HEADLINE_MAX) return said(shown) + more(shown);
  return clipWords(said(1), HEADLINE_MAX - more(1).length) + more(1);
}

/** What a clause ends with when all it says of its subject is that nobody has settled it yet. */
const STILL_OPEN = '(?:is|are|stays?|remains?)\\s+(?:still\\s+|left\\s+)?(?:open(?:\\s+for\\s+you\\s+to\\s+(?:choose|decide))?|undecided|unsettled|unanswered'
  + '|yours(?:\\s+to\\s+(?:choose|decide|settle))?|your\\s+(?:choices?|decisions?|call)|for\\s+you\\s+to\\s+(?:choose|decide)|to\\s+be\\s+(?:chosen|decided|settled|answered))';
/** Such a clause about a number of choices, "both points" or "three choices about how it behaves", or about "the choice". */
const COUNTED_OPEN = new RegExp(`^(?:(?:the\\s+|all\\s+)?(both|\\d+|${NUMBERS.slice(2).join('|')})\\s+(?:open\\s+)?(choices|points|questions)|the\\s+(?:open\\s+)?(choice))((?:\\s+about\\s+[^,;:]+?)?)\\s+${STILL_OPEN}$`, 'i');
/** Such a clause about one question: "how the line sounds is still your choice". */
const NAMED_OPEN = new RegExp(`^((?:what|how|which|who|when|where|whether|until|may|should)\\b[^,;:]*?)\\s+${STILL_OPEN}$`, 'i');
/** Where a sentence's last clause may start: after ";", or after ", so", ", and" or ", but". */
const CLAUSE = /;\s+(?:(?:so|and|but)\s+)?|,\s+(?:so|and|but)\s+/gi;
/** Words of a question that say nothing of which question it is. */
const SMALL = new Set(['the', 'a', 'an', 'is', 'are', 'be', 'do', 'does', 'to', 'of', 'for', 'in', 'on', 'it', 'and', 'or', 'that', 'with', 'should', 'may', 'can', 'when', 'if', 'still']);

/** The words that tell one question from another, a plural read as its singular. */
function tellingWords(text) {
  return choiceKey(text).replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(word => word !== '' && !SMALL.has(word)).map(word => word.replace(/s$/, ''));
}

/**
 * Whether `clause` says only that a choice, or all the choices, of its step are
 * still open, when a person has answered every one it speaks of. `held` is what
 * the step holds (`choicesHeld`): a number has to be the number of its choices,
 * and a question has to be one choice's by every telling word. "Both points"
 * may be its other open items when there are two of those, and "two questions
 * about the phone" need not be its choices, so then nothing is known.
 */
function callsSettledOpen(clause, { choices, others }) {
  const words = clause.trim().replace(/[.!]$/, '');
  const answered = choice => choice.state === 'answered';
  const counts = COUNTED_OPEN.exec(words);
  if (counts) {
    const said = (counts[1] ?? 'one').toLowerCase();
    const number = said === 'both' ? 2 : /^\d+$/.test(said) ? Number(said) : NUMBERS.indexOf(said);
    const choice = /^choices?$/i.test(counts[2] ?? counts[3]);
    if (!choice && (others === number || counts[4] !== '')) return false;
    return number === choices.length && choices.every(answered);
  }
  const named = tellingWords(NAMED_OPEN.exec(words)?.[1] ?? '');
  if (named.length < 2) return false;
  const asked = choices.filter(choice => {
    const question = new Set(tellingWords(choice.question));
    return named.every(word => question.has(word));
  });
  return asked.length === 1 && answered(asked[0]);
}

/** `sentence` without a last clause that calls an answered choice open; empty when it is nothing else, itself when it has none. */
function withoutSettledOpen(sentence, held) {
  if (callsSettledOpen(sentence, held)) return '';
  const start = [...sentence.matchAll(CLAUSE)].find(each => callsSettledOpen(sentence.slice(each.index + each[0].length), held));
  return start === undefined ? sentence : `${sentence.slice(0, start.index)}.`;
}

/**
 * The choices the step `id` holds, of the run's `choices` (`runChoices`), and
 * how many of its other risks are recorded as open.
 */
export function choicesHeld(doc, choices, id) {
  const risks = asShown(doc)?.node_summaries?.[id]?.risks;
  const others = (Array.isArray(risks) ? risks : []).map(riskOf).filter(risk => risk?.tag === 'open' && !risk.ways).length;
  return { choices: choices.filter(each => each.nodes.includes(id)), others };
}

/** `text` without the clauses that call an answered choice open and, with `proposals`, the sentences that open as one, the rest spaced as written; itself when it holds none. */
function withoutSettled(text, held, proposals) {
  let kept = '';
  let rest = text;
  while (rest.trim() !== '') {
    const lead = rest.slice(0, rest.length - rest.trimStart().length);
    const sentence = firstSentence(rest.trimStart());
    const left = proposals && PROPOSAL.test(sentence) ? '' : withoutSettledOpen(sentence, held);
    if (left !== '') kept += lead + left;
    rest = rest.slice(lead.length + sentence.length);
  }
  return kept === text.trimEnd() ? text : kept.trim();
}

/**
 * `entry` once choices of its step are answered: a headline that opens as a
 * proposal, or only calls an answered choice open, says what was chosen,
 * `chosen`, and such words leave the summary and a longer headline. A step with
 * no headline is headed by its summary's first sentence, so there that sentence
 * decides. An entry with none of this is itself. Only the step that raised a
 * choice proposed it: with no `chosen`, a step that holds another's keeps its
 * proposals, and its headline says what was chosen of those it holds.
 */
function settledBy(entry, chosen, held) {
  const summary = typeof entry.summary === 'string' ? entry.summary : '';
  const headline = typeof entry.headline === 'string' && entry.headline.trim() !== '' ? entry.headline.trim() : null;
  const shown = { ...entry };
  const heading = headline ?? firstSentence(summary.trim());
  const proposals = chosen !== null;
  const said = chosen ?? chosenOf(held.choices);
  const left = withoutSettled(heading, held, proposals);
  if (heading !== '' && (left === '' || (proposals && PROPOSAL.test(heading)))) shown.headline = said;
  else if (headline !== null && left !== heading) shown.headline = left;
  const kept = withoutSettled(summary, held, proposals);
  if (kept !== summary) shown.summary = kept === '' ? said : kept;
  return shown;
}

/**
 * A summary entry, `{headline, summary, stories?}` and any other key, as a
 * person reads it. `requirements` and `storyIds` are its step's
 * (`specificationFacts`),
 * `chosen` what a person answered to the choices it raised (`chosenAt`), and
 * `held` the choices it holds (`choicesHeld`).
 */
export function summaryShown(recorded, { requirements = null, storyIds = [], chosen = null, held = { choices: [], others: 0 } } = {}) {
  const entry = chosen === null && held.choices.length === 0 ? recorded : settledBy(recorded, chosen, held);
  const shown = { ...entry };
  for (const field of ['headline', 'summary']) if (typeof entry[field] === 'string') shown[field] = counted(named(entry[field]), requirements);
  if (Array.isArray(entry.stories)) shown.stories = entry.stories.map(story => (typeof story === 'string' ? storyShown(story, storyIds) : story));
  return shown;
}
