/**
 * Whether two recorded answers to one question are the same answer.
 *
 * An answer is recorded in the words a session sent: the option's label, the
 * label as a picker shows it, with "(Recommended)" after it, the label in
 * quotation marks, the label with its description, or the option's id. All of
 * them name one option, so an answer said again in another of these forms is
 * no new answer. Whatever names no option, or could name two, is compared by
 * its words alone.
 *
 * Which question an answer belongs to is the caller's to say: a "Yes" to one
 * question and a "Yes" to another read the same here.
 *
 * Everything here is pure.
 */

import { decisionOf, oneLine } from './items.mjs';

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim() !== '';

/** The mark a picker puts on the option it recommends. */
const MARK = /\s*\(recommended\)/gi;

/** An answer's words as two are compared: no mark, no quotation marks around or in it, one case, one spacing, no closing stop. */
function plain(text) {
  return oneLine(text).normalize('NFC').replace(MARK, '').replace(/["“”„«»]/g, '')
    .replace(/^\s*['‘](.*)['’]\s*$/s, '$1').replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim().toLowerCase();
}

/** Whether `text`, already `plain`, is `label` with `description` after it, a dash, a colon, a stop, a comma or brackets between them. */
function isDescribed(text, label, description) {
  if (label === '' || description === '' || !text.startsWith(label)) return false;
  const rest = text.slice(label.length);
  return /^\s*[—–:.,(-]/.test(rest) && [rest, rest.replace(/\)$/, '')].some(each => each.replace(/^\s*[—–:.,(-]\s*/, '') === description);
}

/** The ids of the options of `options` that `text` names whole. */
function namedBy(text, options) {
  const said = plain(text);
  if (said === '') return [];
  return options.filter(({ id, label, description }) => {
    const name = plain(label ?? '');
    return said === plain(id ?? '') || said === name || isDescribed(said, name, plain(description ?? ''));
  }).map(option => option.id);
}

/**
 * What an item's answer names among `options`: `{ids}`, the options it chose,
 * `{unclear: true}` for words that fit two, or `{}` for none. The ids an item
 * records, `chosen` or a choice's `way`, say it before its words do.
 */
function choiceOf(item, options) {
  const recorded = Array.isArray(item.chosen) ? item.chosen : isText(item.way) ? [item.way] : [];
  if (recorded.length && recorded.every(id => options.some(option => option.id === id))) return { ids: recorded };
  const parts = Array.isArray(item.answer) ? item.answer : [item.answer];
  if (!parts.length || !parts.every(isText)) return {};
  const named = parts.map(part => namedBy(part, options));
  if (named.some(ids => ids.length > 1)) return { unclear: true };
  return named.every(ids => ids.length === 1) ? { ids: named.map(([id]) => id) } : {};
}

const sameSet = (a, b) => a.length === b.length && a.every(id => b.includes(id));

/** Whether `item` records the one option id that `other` gives as its words. */
function saysIdOf(item, other) {
  const ids = Array.isArray(item.chosen) ? item.chosen : isText(item.way) ? [item.way] : [];
  return ids.length === 1 && isText(ids[0]) && isText(other.answer) && plain(other.answer) === plain(ids[0]);
}

/**
 * Do two answers to one question give the same answer: the same checkpoint
 * option, else the same answer, else the same decision? `optionsOf()` gives the
 * question's options, `[{id, label, description}]`, empty when the run does not
 * know them; it is called only when the words alone do not settle it.
 */
export function sameGiven(a, b, optionsOf = () => []) {
  if (typeof a.option === 'string' || typeof b.option === 'string') return a.option === b.option;
  if (!Object.hasOwn(a, 'answer') && !Object.hasOwn(b, 'answer')) return decisionOf(a)?.decision === decisionOf(b)?.decision;
  if (Array.isArray(a.chosen) && Array.isArray(b.chosen) && !sameSet(a.chosen, b.chosen)) return false;
  if (JSON.stringify(a.answer ?? null) === JSON.stringify(b.answer ?? null)) return true;
  const options = optionsOf();
  const [one, two] = [choiceOf(a, options), choiceOf(b, options)];
  if (one.unclear || two.unclear) return false;
  if (one.ids && two.ids) return sameSet(one.ids, two.ids);
  if (saysIdOf(a, b) || saysIdOf(b, a)) return true;
  return isText(a.answer) && isText(b.answer) && plain(a.answer) !== '' && plain(a.answer) === plain(b.answer);
}
