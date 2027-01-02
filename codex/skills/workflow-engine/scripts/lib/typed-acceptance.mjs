/**
 * What a person typed at a checkpoint in place of an option, where it speaks of
 * accepting a risk: the one risk it plainly accepts, or the risks to ask about.
 *
 * Only a sentence that says nothing beside the acceptance counts: how it opens,
 * then the risk's own words in their own order, all of them but
 * what a bracket in it holds. Any other word can be a condition, a request or a refusal, and no list of such words is
 * ever whole, so one is enough for doubt. In doubt nothing is accepted and the
 * person is asked with the option: one question more is cheap.
 */

import { oneLine } from './items.mjs';

/** How a sentence that accepts opens, with the risk after it, and the same where it names none. */
const OPENS = /^(?:(?:yes|ok|okay)[,.!]? )?(?:(?:i|we) (?:do )?)?accept (?:(?:the|this) risk )?that /i;
const NAMELESS = /^(?:(?:yes|ok|okay)[,.!]? )?(?:(?:i|we) (?:do )?)?accept (?:the|this) risk$/i;
/** How a sentence that takes an acceptance back opens, and the same where it names no risk. */
const REFUSES = /^(?:no[,.!]? )?(?:i|we) (?:do not|don['\u2019]t|no longer) accept (?:(?:the|this) risk )?that /i;
const NAMELESS_REFUSAL = /^(?:no[,.!]? )?(?:i|we) (?:do not|don['\u2019]t|no longer) accept (?:the|this) risk$/i;
/** The one thing that may follow: what the option itself says, "and list it". */
const LISTED = /(?:[.,;]| and|, and) (?:please )?list it(?: as accepted)?$/i;
/** What a sentence may leave out of a risk: a bracket, which explains it. */
const BRACKET = /\(([^()]*)\)|\[([^[\]]*)\]/g;
/** A bracket that opens with one of these says something else than the risk without it. */
const GOES_ON = new Set('and or but nor not never no if unless until except only when while without'.split(' '));
/** Signs that take nothing back; any other, such as a crossed-out word or a doubting "…", does. */
const PLAIN = /[\p{L}\p{N}\s.,;:!'"\u2018\u2019\u201c\u201d()[\]/\u2013\u2014-]/gu;

// A minus before a number is part of it.
const wordsOf = text => (oneLine(text).normalize('NFC').toLowerCase().replace(/\u2019/g, '\'').replace(/\u2212/g, '-').match(/(?:(?<![\p{L}\p{N}])-(?=\p{N}))?[\p{L}\p{N}]+(?:'\p{L}+)?/gu) ?? []).filter(word => !['a', 'an', 'the'].includes(word));
/** The words of a risk a sentence may say: all of them, and those outside its brackets. */
const readingsOf = text => [wordsOf(text), wordsOf(oneLine(text).replace(BRACKET, (whole, round, square) => (GOES_ON.has(wordsOf(round ?? square)[0]) ? whole : ' ')))];
const startsWith = (words, first) => first.every((word, index) => words[index] === word);

/**
 * The name of the risk `text` accepts, or null. `listed` are the risks the
 * question listed in full, `{name, words}`, and `open` the words of every risk
 * open there, those it only counted among them.
 */
export function acceptedInWords(text, listed, open) {
  const whole = oneLine(text).replace(/(?<!\.)[.!]$/, '').replace(LISTED, '');
  if (NAMELESS.test(whole)) return listed.length === 1 && open.length === 1 ? listed[0].name : null;
  if (!OPENS.test(whole) || /\.\./.test(text)) return null;
  return theOneSaid(whole.replace(OPENS, ''), listed, open);
}

/** The one of `listed` whose words `said` are, all of them and nothing else, where they begin no other risk of `open`; or null. */
function theOneSaid(said, listed, open) {
  const first = wordsOf(said);
  const meant = listed.filter(each => readingsOf(each.words).some(own => own.length === first.length && startsWith(own, first)));
  if (meant.length !== 1 || open.filter(words => readingsOf(words).some(own => startsWith(own, first))).length > 1) return null;
  return [...said.replace(PLAIN, '')].some(sign => !meant[0].words.includes(sign)) ? null : meant[0].name;
}

/**
 * The name of the one of `points` whose acceptance `text` takes back, or null,
 * read as strictly as an acceptance; `asked` is the only one its own question
 * is about, which "the risk" alone means there.
 */
export function refusedInWords(text, points, asked = null) {
  const whole = oneLine(text).replace(/(?<!\.)[.!]$/, '').replace(/,? after all$/i, '');
  if (NAMELESS_REFUSAL.test(whole)) return asked;
  return REFUSES.test(whole) && !/\.\./.test(text) ? theOneSaid(whole.replace(REFUSES, ''), points, points.map(each => each.words)) : null;
}

/** Whether `text` says that something is not accepted, or taken back. */
export const speaksOfRefusing = text => /\b(?:not|never|no longer|cannot)\b[^.;]*\baccept|n['\u2019]t\b[^.;]*\baccept|\bunaccept|\b(?:take|took|taking) back\b|\bwithdraw/i.test(text);
/** Whether `text` only refuses: no other acceptance stands in it. */
export const onlyRefuses = text => speaksOfRefusing(text) && (text.match(/accept/gi) ?? []).length < 2;
/** Whether `text` calls what it speaks of a risk. */
export const saysRisk = text => /\brisks?\b/i.test(text);

/** Words that tell no risk from another. */
const COMMON = new Set(('accept accepted accepting acceptable acceptance risk risks list listed known leave left keep that this these those there their they them then than with from have been into will shall would could should '
  + 'here please open point issue about when what which while only just also because before after some such very more most does done make made being each other').split(' '));
const telling = text => new Set(wordsOf(text).filter(word => word.length > 3 && !COMMON.has(word)).map(word => word.slice(0, 5)));

/** Whether `text` speaks of accepting, whatever it says of it. */
export const speaksOfAccepting = text => /\b(?:un)?accept/i.test(text);

/** Whether `text` opens as an acceptance, whatever follows: an answer that only holds the word does not. */
export const opensAccepting = text => /^(?:(?:yes|ok|okay)[,.!]? )?(?:(?:i|we) (?:do )?)?accept\b/i.test(oneLine(text));

/** The names of the risks a sentence in doubt may be about: each of `listed` it shares a telling word with, or the only one there where it speaks of "the risk" alone. */
export function mayMean(text, listed) {
  const said = telling(text);
  const shared = listed.filter(each => [...telling(each.words)].some(word => said.has(word)));
  const one = shared.length === 0 && listed.length === 1 && /\brisk\b|\baccept(?:ed)? (?:it|this)\b/i.test(text);
  return (one ? listed : shared).map(each => each.name);
}
