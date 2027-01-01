/**
 * A risk accepted in a person's own words, typed at a checkpoint in place of
 * an option: which one of the risks that question listed the sentence accepts.
 *
 * In doubt it is none, and the person is asked once, with the option: a
 * sentence that refuses, doubts, sets a condition or a time or asks for
 * something else about the risk accepts nothing, and neither does one that
 * could mean two of them.
 */

import { oneLine } from './items.mjs';

/** How a sentence that accepts opens: what follows is what it accepts. */
const OPENS = /^(?:(?:yes|ok|okay|fine|right|sure)[,.!]?\s+)?(?:(?:i|we)(?:['\u2019]ll| will| do| can| hereby| fully)?\s+)?accept(?:\s+(?!no\b|none\b|nothing\b|nobody\b|neither\b|only\b)|[.,!:;]|$)/i;

/** Words that take an acceptance back, doubt it, tie it to a condition or a time, or ask for the risk to be mended. */
const DOUBTS = new Set(('not no none nothing never neither nor cannot without if unless until till once when while whenever before after later soon today tomorrow now temporarily only except but however though '
  + 'although instead rather provided providing assuming condition conditions maybe perhaps possibly probably might may should would could think guess suppose unsure sure doubt wait first fix fixed repair remove '
  + 'mend solve change reject refuse decline undo').split(' '));

/** Words that say that a risk is accepted, and not which one. */
const FRAME = new Set('accept accepted accepting risk risks list listed listing leave left keep known tradeoff trade yes okay fine right that this these those the and its with from have been into there their they them will shall here please open point issue'.split(' '));

const wordsOf = text => oneLine(text).normalize('NFC').toLowerCase().replace(/\u2019/g, '\'').match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? [];
const contentOf = text => new Set(wordsOf(text).filter(word => word.length > 3 && !FRAME.has(word)).map(word => word.slice(0, 5)));
const shared = (one, other) => [...one].filter(word => other.has(word)).length;
const counted = words => words.reduce((count, word) => count.set(word, (count.get(word) ?? 0) + 1), new Map());

/**
 * The name of the risk `text` accepts, or null. `listed` are the risks the
 * question listed in full, `{name, words}`, and `open` the words of every risk
 * open there, those it only counted among them.
 */
export function acceptedInWords(text, listed, open) {
  if (!OPENS.test(oneLine(text)) || text.includes('?')) return null;
  const said = contentOf(text);
  const named = listed.filter(each => {
    const own = contentOf(each.words);
    const held = shared(said, own);
    return held >= 2 && held * 5 >= said.size * 3 && !open.some(words => oneLine(words) !== oneLine(each.words) && shared(said, contentOf(words)) * 2 >= held);
  });
  // A bare "I accept" can be the answer to the checkpoint itself.
  const meant = named.length === 1 ? named[0] : said.size === 0 && /\brisk\b/i.test(text) && listed.length === 1 && open.length === 1 ? listed[0] : undefined;
  if (meant === undefined) return null;
  // A word of doubt is one unless the risk itself says it, and as often.
  const own = counted(wordsOf(meant.words));
  const doubts = [...counted(wordsOf(text))].some(([word, times]) => (DOUBTS.has(word) || /n't$/.test(word)) && times > (own.get(word) ?? 0));
  return doubts ? null : meant.name;
}
