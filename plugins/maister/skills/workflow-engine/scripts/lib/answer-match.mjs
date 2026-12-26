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
  return /^\s*[—–:.,(-]/.test(rest) && [rest, rest.replace(/\)$/, '')].some(each => each.replace(/^\s*[—–:.,(-]\s*/, '').replace(/[.\s]+$/, '') === description);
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

/** The option ids an item records beside its words: `chosen`, or a choice's `way`. */
function recordedIds(item) {
  return Array.isArray(item.chosen) ? item.chosen : isText(item.way) ? [item.way] : [];
}

/** Whether `text` is the labels of the options `ids` one after another, in any order, and nothing else. */
function listsLabels(text, ids, options) {
  const labels = ids.map(id => plain(options.find(option => option.id === id)?.label ?? '')).sort((a, b) => b.length - a.length);
  if (labels.length < 2 || labels.includes('')) return false;
  let rest = plain(text);
  for (const label of labels) {
    if (!rest.includes(label)) return false;
    rest = rest.replace(label, () => ' ');
  }
  return /^(?:[\s,;&+]|\band\b)*$/.test(rest);
}

/**
 * What an item's answer names among `options`: `{ids}`, the options it chose,
 * `{unclear: true}` for words that fit two, or `{}` for none. Its words say it.
 * The ids it records only tell apart what the words leave open, since an answer
 * sent with other words may still carry the ids of the one before.
 */
function choiceOf(item, options) {
  const recorded = recordedIds(item);
  const parts = Array.isArray(item.answer) ? item.answer : [item.answer];
  if (!parts.length || !parts.every(isText)) return {};
  if (parts.length === 1 && listsLabels(parts[0], recorded, options)) return { ids: recorded };
  const named = parts.map(part => namedBy(part, options));
  if (named.every(ids => ids.length === 1)) return { ids: named.map(([id]) => id) };
  if (!named.some(ids => ids.length > 1)) return {};
  return parts.length === 1 && recorded.length === 1 && named[0].includes(recorded[0]) ? { ids: recorded } : { unclear: true };
}

const sameSet = (a, b) => a.length === b.length && a.every(id => b.includes(id));

/** Whether `sent` gives as its words the one option id that `held` records. */
function saysIdOf(held, sent) {
  const ids = recordedIds(held);
  return ids.length === 1 && isText(ids[0]) && isText(sent.answer) && plain(sent.answer) === plain(ids[0]);
}

/**
 * Does `sent` give the answer `held` gives to the same question: the same
 * checkpoint option, else the same answer, else the same decision? `optionsOf()`
 * gives the question's options, `[{id, label, description}]`, empty when the run
 * does not know them; it is called only when the words alone do not settle it.
 */
export function sameGiven(held, sent, optionsOf = () => []) {
  if (typeof held.option === 'string' || typeof sent.option === 'string') return held.option === sent.option;
  if (!Object.hasOwn(held, 'answer') && !Object.hasOwn(sent, 'answer')) return decisionOf(held)?.decision === decisionOf(sent)?.decision;
  if (Array.isArray(held.chosen) && Array.isArray(sent.chosen) && !sameSet(held.chosen, sent.chosen)) return false;
  if (JSON.stringify(held.answer ?? null) === JSON.stringify(sent.answer ?? null)) return true;
  const options = optionsOf();
  const [one, two] = [choiceOf(held, options), choiceOf(sent, options)];
  if (one.unclear || two.unclear) return false;
  if (one.ids && two.ids) return sameSet(one.ids, two.ids);
  if (saysIdOf(held, sent)) return true;
  return isText(held.answer) && isText(sent.answer) && plain(held.answer) !== '' && plain(held.answer) === plain(sent.answer);
}
