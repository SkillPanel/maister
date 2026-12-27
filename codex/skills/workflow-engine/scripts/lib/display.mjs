/**
 * The display data: what a viewer draws beside a node and what it calls it.
 *
 * A definition's top-level `display:` block carries these sub-maps: `icons`, one
 * of the seven hints a viewer knows how to draw, and `titles`, the words an
 * operator reads in place of the id, each keyed by node id; `option_labels`,
 * keyed by gate id and then option id, the words an operator picks in place of
 * an option id; `headers`, keyed by gate id, the short chip a picker shows
 * above a gate's question; `asks`, keyed by gate id, the question asked in place
 * of the gate's title; `part_asks`, keyed by gate id, the question asked of
 * a run given a part; `revised_asks`, keyed by gate id, the question asked when
 * the gate's own revise sent the run back to it; and `gate_kinds`, keyed by gate id, what kind of
 * checkpoint the gate is; and `main_result`, the ordered list of pages that are
 * the run's main result, the first one written winning; `option_outcomes`,
 * keyed by gate and then option, the sentence saying what an answer leads to;
 * `opening_checkpoints`, keyed by gate, the `headline` and `reason` of a
 * checkpoint that closes no step; and `subjects`, keyed by gate, the
 * `<node>.<artifact key>` of the document the checkpoint asks to approve.
 * None is graph data. All stay outside the canonical
 * node list and therefore outside the hash, so correcting a glyph, a title or a
 * label moves no frozen run and no chain. An answer is still recorded by its
 * option id: a label is only what the operator reads.
 *
 * Every reader that shows a node to a person goes through this module — the
 * dashboard projection, the gate brief, the diagram — so the merge order and
 * the fallback exist once. Two copies of "what is this node called" would let
 * the dashboard and the gate question name one phase two ways.
 *
 * Pure: no filesystem, no clock. Zero dependencies, `node:` builtins only,
 * Node >= 20.
 */

/**
 * The icon hints a viewer knows how to draw, in the order the prose tables list
 * them. The validator refuses anything else and the projection filters to them,
 * so both read this one list.
 */
export const ICON_HINTS = ['analysis', 'spec', 'plan', 'code', 'verify', 'docs', 'done'];

/**
 * The kinds of checkpoint a gate may be declared as, by what it approves. A
 * closed list: a reader outside the run routes and labels a checkpoint by its
 * kind, so a name it has never seen would be a gate it cannot place. The
 * validator refuses anything else and the merge filters to them. A kind is a
 * label and nothing more: nothing that classes a gate reads it.
 */
export const GATE_KINDS = ['scope-approval', 'direction-approval', 'design-approval', 'technical-design', 'specification', 'plan-approval', 'code-approval', 'verification-approval', 'findings-approval', 'documentation-approval'];

/**
 * The characters a title may not carry. A title is one line: the gate brief's
 * `--oneline` form is carried by a flow-safe state value, and a line break in a
 * title would end a line the brief's grammar owns.
 */
export const TITLE_BREAKS = /[\r\n\t]/;

/** The most characters a gate header may carry: the width of a picker's chip. */
export const HEADER_MAX = 12;

/**
 * The words a readable id spells in capitals wherever they stand, so
 * `deliver-notes-api` reads `Deliver notes API` rather than `Deliver notes api`.
 * Kept short: a word missing here reads in lower case, which is still a sentence.
 */
export const ACRONYMS = new Set(['api', 'ui', 'ux', 'cli', 'csv', 'json', 'yaml', 'html', 'http', 'url', 'sql', 'id', 'pr', 'tdd', 'e2e']);

/**
 * A node id made readable: dashes become spaces and it reads in sentence case,
 * the first word capitalized and every word in `ACRONYMS` in capitals, so
 * `gap-analysis` reads `Gap analysis` and `deliver-notes-api` reads `Deliver
 * notes API`. The fallback for any node the definition gives no title — a
 * definition of your own is valid without one.
 */
export function humanize(id) {
  return String(id)
    .split('-')
    .filter(word => word !== '')
    .map((word, index) => {
      if (ACRONYMS.has(word.toLowerCase())) return word.toUpperCase();
      return index === 0 ? word[0].toUpperCase() + word.slice(1) : word;
    })
    .join(' ');
}

/** The title a reader shows for `id`: the definition's own, else the humanized id. */
export function titleOf(titles, id) {
  return titles && Object.hasOwn(titles, id) ? titles[id] : humanize(id);
}

/** Whether a title value is one a reader may show: a non-empty, one-line string. */
export function isTitle(value) {
  return typeof value === 'string' && value.trim() !== '' && !TITLE_BREAKS.test(value);
}

/** Small words a header never opens on once the words it shares with another are gone; "no" stays, which turns a meaning round. */
const HEADER_LEAD_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with']);

/** Small words a cut header never ends on, each needing the word after it: "Setting the" and "Held, no" read as cut where "Setting" and "Held" do not. */
const HEADER_TAIL_WORDS = new Set([
  'a', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'but', 'by', 'every', 'for', 'from', 'how', 'if', 'in', 'into', 'is', 'its', 'no', 'not', 'of', 'on', 'or',
  'per', 'than', 'that', 'the', 'their', 'this', 'to', 'what', 'when', 'where', 'which', 'who', 'whose', 'why', 'with', 'without', 'your',
]);

/**
 * `text` as a header a picker's chip shows whole, never cut inside a word and
 * never ending in "…": the text itself when it fits `HEADER_MAX`; else its
 * leading whole words that fit, any small word they end on dropped; else
 * `fallback`. The full name stays in the question text, which the chip only
 * labels. `wordsHeader` reads further words before it falls back.
 */
export function fittedHeader(text, fallback) {
  const whole = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (whole !== '' && [...whole].length <= HEADER_MAX) return whole;
  const kept = [];
  for (const word of whole.split(' ')) {
    if ([...[...kept, word].join(' ')].length > HEADER_MAX) break;
    kept.push(word);
  }
  while (kept.length && HEADER_TAIL_WORDS.has(kept.at(-1).toLowerCase())) kept.pop();
  // A leftover ending in a separator ("Setting —") is trimmed of it.
  const words = kept.join(' ').replace(/[\s,;:—–-]+$/u, '');
  return words === '' ? fallback : words;
}

/** Words that open a question or carry its verb, which say nothing of what it is about; `choiceHeader` neither opens nor ends on one. */
const QUESTION_WORDS = new Set([
  'after', 'before', 'can', 'could', 'did', 'do', 'does', 'get', 'gets', 'go', 'goes', 'happen', 'happens', 'has', 'have', 'it', 'may', 'must', 'shall', 'should',
  'there', 'they', 'until', 'was', 'were', 'will', 'would',
]);

/** Words that make "How" a measure worth keeping: "How long", "How many". */
const MEASURES = new Set(['far', 'few', 'long', 'many', 'much', 'often', 'soon']);

/**
 * The headers `text` offers beyond its leading words, in its order: from each
 * word that is no small one, the whole words that fit up to the next
 * punctuation, any small word they end on dropped, the first letter a
 * capital. `skip` adds words that neither open nor end one.
 */
function laterHeaders(text, skip = new Set()) {
  const key = word => word.toLowerCase();
  const words = String(text ?? '').split(/\s+/).map(word => ({
    word: word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), ends: /[^\p{L}\p{N}]$/u.test(word),
  }));
  const small = word => word === '' || skip.has(key(word)) || HEADER_TAIL_WORDS.has(key(word));
  const found = words.flatMap(({ word }, at) => {
    const measure = key(word) === 'how' && MEASURES.has(key(words[at + 1]?.word ?? ''));
    if (!measure && key(word) !== 'no' && (small(word) || HEADER_LEAD_WORDS.has(key(word)))) return [];
    const kept = [];
    for (const next of words.slice(at)) {
      if (next.word === '' || [...[...kept, next.word].join(' ')].length > HEADER_MAX) break;
      kept.push(next.word);
      if (next.ends) break;
    }
    while (kept.length && small(kept.at(-1))) kept.pop();
    const header = kept.join(' ');
    return header === '' ? [] : [header.charAt(0).toUpperCase() + header.slice(1)];
  });
  return [...new Set(found)];
}

/** The letters two headers must not both open with, where another word is left to take: "Renewal" and "Renewing" read alike at a glance. */
const ALIKE = 5;

/** The first of `candidates` that is none of `taken`, one that also opens unlike them before one that does not; or undefined. */
function apartFrom(candidates, taken) {
  const used = taken.map(header => header.toLowerCase());
  const opening = header => header.toLowerCase().slice(0, ALIKE);
  const free = candidates.filter(header => !used.includes(header.toLowerCase()));
  return free.find(header => !used.some(other => opening(other) === opening(header))) ?? free[0];
}

/** `text` as a header: as `fittedHeader` makes it, else the first of its later words that fit (`laterHeaders`), else `fallback`. */
export function wordsHeader(text, fallback) {
  return fittedHeader(text, '') || (laterHeaders(text)[0] ?? fallback);
}

/**
 * The header of a question known by its text alone, an open choice's: the
 * first words in it that say what it asks about ("When does the first text
 * go?" reads "First text"), never those of `others`, the questions listed
 * before it at the same checkpoint, whose headers are made the same way; else
 * `fallback`.
 */
export function choiceHeader(question, others, fallback) {
  const taken = [];
  for (const text of [...others, question]) taken.push(apartFrom(laterHeaders(text, QUESTION_WORDS), taken) ?? '');
  return taken.at(-1) || fallback;
}

/**
 * The headers of one call's questions, each as `fittedHeader` makes it, a name
 * whose leading words do not fit by its later ones (`laterHeaders`), and no two alike: a chip only labels its question, and two tabs that read the
 * same cannot be told apart. Headers that clash give up the leading words
 * their names share, and any small word then first, and are fitted from what
 * is left ("Rating control" and "Rating in the list" read "Control" and
 * "List"). When that leaves one empty, or still alike, each takes its place
 * among them as a number ("Rating 1", "Rating 2"), or `fallbackOf(index)`
 * where the number does not fit. Whole words, within `HEADER_MAX`, never "…".
 */
export function distinctHeaders(names, fallbackOf) {
  const texts = names.map(name => String(name ?? '').replace(/\s+/g, ' ').trim());
  const headers = texts.map(text => fittedHeader(text, ''));
  headers.forEach((header, index) => {
    if (header === '') headers[index] = apartFrom(laterHeaders(texts[index]), headers.filter(Boolean)) ?? fallbackOf(index);
  });
  const key = header => header.toLowerCase();
  const groups = new Map();
  headers.forEach((header, index) => groups.set(key(header), [...(groups.get(key(header)) ?? []), index]));
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const words = group.map(index => texts[index].split(' '));
    let shared = 0;
    while (words.every(each => each.length > shared && key(each[shared]) === key(words[0][shared]))) shared += 1;
    const rest = words.map(each => {
      const left = each.slice(shared);
      while (left.length && HEADER_LEAD_WORDS.has(key(left[0]))) left.shift();
      const text = left.join(' ');
      return text === '' ? '' : fittedHeader(text.charAt(0).toUpperCase() + text.slice(1), '');
    });
    const others = new Set(headers.filter((_, index) => !group.includes(index)).map(key));
    const usable = rest.every(header => header !== '' && !others.has(key(header))) && new Set(rest.map(key)).size === rest.length;
    group.forEach((index, place) => {
      const numbered = `${headers[index]} ${place + 1}`;
      headers[index] = usable ? rest[place] : [...numbered].length <= HEADER_MAX ? numbered : fallbackOf(index);
    });
  }
  return headers;
}

/** Whether a header value is one a picker can show whole: a title within `HEADER_MAX`. */
export function isHeader(value) {
  return isTitle(value) && [...value].length <= HEADER_MAX;
}

/** The one reference a part ask takes: the run's `part` input, the name of the part it builds. */
export const PART_REFERENCE = '${inputs.part}';

/**
 * Whether a part ask is one a reader may show: a one-line question holding the
 * part's name, and no other reference, which would reach the person as typed.
 */
export function isPartAsk(value) {
  return isTitle(value) && value.includes(PART_REFERENCE) && !value.replaceAll(PART_REFERENCE, '').includes('${');
}

/** A part's name on one line, '' when the run was given none. */
function partName(part) {
  return typeof part === 'string' ? part.replace(/\s*[\r\n]+\s*/g, ' ').trim() : '';
}

/**
 * The question `gate` asks a run that is one part of a larger delivery: its
 * part ask with the part's name in place of the reference, on one line. Null
 * when the gate has no part ask or the run was given no part, so the gate's
 * own question stands.
 */
export function partAskOf({ part_asks: asks } = {}, gate, part) {
  const name = partName(part);
  if (name === '' || !asks || !Object.hasOwn(asks, gate)) return null;
  return asks[gate].replaceAll(PART_REFERENCE, name);
}

/** Whether an ask or a revised ask is one a reader may show: a question on one line, with no reference, which would reach the person as typed. */
export function isRevisedAsk(value) {
  return isTitle(value) && !value.includes('${');
}

/** The question the definition gives `gate` in place of its title, or null when it gives none. */
export function plainAskOf(display, gate) {
  return display?.asks && Object.hasOwn(display.asks, gate) ? display.asks[gate] : null;
}

/**
 * The question `gate` asks again after its own revise, or null when the
 * definition gives none. A gate that names the part it asks about keeps naming
 * it: the part's name stands in front, in quotation marks, since it is often a
 * whole phrase; typographic ones, which a driven request carries unchanged
 * (`flowLine`).
 */
export function revisedAskOf(display, gate, part) {
  const asks = display?.revised_asks;
  if (!asks || !Object.hasOwn(asks, gate)) return null;
  return partAskOf(display, gate, part) === null ? asks[gate] : `Part “${partName(part)}”: ${asks[gate]}`;
}

/**
 * An option id made readable as a choice: dashes become spaces and only the
 * first word is capitalized, so `continue-past-analysis` reads `Continue past
 * analysis`. The fallback for any option the definition gives no label.
 */
export function sentence(id) {
  const words = String(id).split('-').filter(word => word !== '');
  if (!words.length) return '';
  return [words[0][0].toUpperCase() + words[0].slice(1), ...words.slice(1)].join(' ');
}

/** The label a picker shows for `option` of `gate`: the definition's own, else the readable id. */
export function labelOf(labels, gate, option) {
  const own = labels && Object.hasOwn(labels, gate) ? labels[gate] : null;
  return own && Object.hasOwn(own, option) ? own[option] : sentence(option);
}

/**
 * The header a picker shows above `gate`'s question: the definition's own; else
 * the title of the node the gate closes, when it fits; else the leading whole
 * words of the gate's own title, then of the closing title (`fittedHeader`);
 * else `GATE_HEADER`. Never longer than `HEADER_MAX`, never cut in a word.
 */
export function headerOf({ headers, titles }, gate, closing = null) {
  if (headers && Object.hasOwn(headers, gate)) return headers[gate];
  if (closing !== null) {
    const title = titleOf(titles, closing);
    if ([...title].length <= HEADER_MAX) return title;
  }
  const own = fittedHeader(titleOf(titles, gate), '');
  if (own !== '') return own;
  return closing !== null ? fittedHeader(titleOf(titles, closing), GATE_HEADER) : GATE_HEADER;
}

/** A gate's header when neither its title nor the closing step's has a word that fits. */
export const GATE_HEADER = 'Checkpoint';

/** The kind `gate` is declared as, one of `GATE_KINDS`, or null when the definition declares none. */
export function gateKindOf({ gate_kinds: kinds } = {}, gate) {
  return kinds && Object.hasOwn(kinds, gate) ? kinds[gate] : null;
}

/** The most characters an option's outcome sentence may carry. */
export const OUTCOME_MAX = 200;
/** The most characters an opening checkpoint's headline, and its reason, may carry. */
export const OPENING_HEADLINE_MAX = 220;
export const OPENING_REASON_MAX = 200;

/** Whether `value` is an outcome sentence: one line of 1 to `OUTCOME_MAX` characters, ending in `.`, `!` or `?`. */
export function isOutcome(value) {
  return typeof value === 'string' && value !== '' && !/[\r\n]/.test(value) && [...value].length <= OUTCOME_MAX && /[.!?]$/.test(value);
}

/** Whether `value` is an opening checkpoint's one-line text of at most `max` characters. */
function isLine(value, max) {
  return typeof value === 'string' && value.trim() !== '' && !/[\r\n]/.test(value) && [...value].length <= max;
}

/** Whether `value` is an opening checkpoint entry: `headline` and `reason` only, each one line within its limit, at least one given. */
export function isOpening(value) {
  if (!isMap(value)) return false;
  const keys = Object.keys(value);
  if (!keys.length || keys.some(key => key !== 'headline' && key !== 'reason')) return false;
  return (value.headline === undefined || isLine(value.headline, OPENING_HEADLINE_MAX))
    && (value.reason === undefined || isLine(value.reason, OPENING_REASON_MAX));
}

/** Whether `value` is a subject reference: a node id and one of its artifact keys joined by a dot. */
export function isSubjectRef(value) {
  return isResultRef(value) && value.includes('.');
}

/**
 * The shape of one `main_result` reference: a node id, or a node id and one of
 * its artifact keys joined by a dot (`verification.report`). A bare node names
 * that step's first page; a key names the page of that declared artifact — a
 * companion document, an explainer or a mockups folder.
 */
const RESULT_REF = /^[a-z][a-z0-9-]{1,40}(?:\.[a-z][a-z0-9_]*)?$/;

/** Whether `value` is a `main_result` reference a reader may use. */
export function isResultRef(value) {
  return typeof value === 'string' && RESULT_REF.test(value);
}

/**
 * Whether `value` is a `main_result` list the merge takes: references, none
 * twice. Anything else contributes nothing, as a malformed companion list does.
 */
export function isResultList(value) {
  return Array.isArray(value) && value.every(isResultRef) && new Set(value).size === value.length;
}

/** A `main_result` reference split into its node and its artifact key, the key null for a bare node. */
export function resultRefParts(ref) {
  const at = ref.indexOf('.');
  return at < 0 ? { node: ref, key: null } : { node: ref.slice(0, at), key: ref.slice(at + 1) };
}

/** The outcome sentence the definition gives `option` of `gate`, or null. */
export function outcomeOf({ option_outcomes: outcomes } = {}, gate, option) {
  const own = outcomes && Object.hasOwn(outcomes, gate) ? outcomes[gate] : null;
  return own && Object.hasOwn(own, option) ? own[option] : null;
}

/** The `{headline?, reason?}` the definition gives the checkpoint `gate` opens a run with, or null. */
export function openingOf({ opening_checkpoints: openings } = {}, gate) {
  return openings && Object.hasOwn(openings, gate) ? openings[gate] : null;
}

/** The `<node>.<artifact key>` the definition names as the document `gate` asks to approve, or null. */
export function subjectRefOf({ subjects } = {}, gate) {
  return subjects && Object.hasOwn(subjects, gate) ? subjects[gate] : null;
}

/**
 * The word a viewer shows for the run's delegation record, `nested` or
 * `inline`, read off `orchestrator.options.delegation.mode` of a parsed state
 * document; null when the run recorded none, or a mode no viewer knows.
 */
export function delegationOf(doc) {
  const orchestrator = isMap(doc) && isMap(doc.orchestrator) ? doc.orchestrator : null;
  const options = orchestrator && isMap(orchestrator.options) ? orchestrator.options : null;
  const mode = options && isMap(options.delegation) ? options.delegation.mode : null;
  return DELEGATION_MODES.includes(mode) ? mode : null;
}

/** The delegation modes the freeze records. */
const DELEGATION_MODES = ['nested', 'inline'];

/**
 * The display a resolved graph carries: `{icons, titles, option_labels,
 * headers, asks, part_asks, revised_asks, gate_kinds, main_result, option_outcomes,
 * opening_checkpoints, subjects}`, each but `main_result` a
 * null-prototyped map keyed by node id — `option_labels` one level deeper, by
 * option id, and merged option by option, so an overlay can relabel one option
 * of a gate and keep the base's label for the other. `main_result` is a list,
 * and a later layer's list replaces the earlier one whole; an empty list or
 * `null` clears it, so a workflow that names nothing has an empty list.
 *
 * Base first, then each overlay's own `display:`, then the `display:` of each
 * overlay's selected profile — the order the resolver applies operations in, so
 * an overlay can title the nodes it adds and retitle the base's, and a profile
 * has the last word. Later entries win, key by key. A layer that titles a gate
 * and gives it no ask drops the ask of the layers before: the title is the
 * question its author sees asked.
 *
 * Values are filtered here as well as in the validator: the validator guards
 * what an author writes and this guards what a reader is handed, and an ejected
 * or hand-edited definition passes through only one of the two. A malformed
 * block contributes nothing rather than failing the reader.
 *
 * `definition` and each overlay are the `{file, doc}` pairs the reader returns;
 * a bare document is accepted too.
 */
export function displayOf({ definition = null, overlays = [], profile = null } = {}) {
  const icons = Object.create(null);
  const titles = Object.create(null);
  const labels = Object.create(null);
  const headers = Object.create(null);
  const asks = Object.create(null);
  const partAsks = Object.create(null);
  const revisedAsks = Object.create(null);
  const kinds = Object.create(null);
  const outcomes = Object.create(null);
  const openings = Object.create(null);
  const subjects = Object.create(null);
  let mainResult = [];
  const blocks = [docOf(definition)?.display];
  for (const overlay of overlays) blocks.push(docOf(overlay)?.display);
  if (profile !== null) {
    for (const overlay of overlays) {
      const profiles = docOf(overlay)?.profiles;
      if (isMap(profiles) && isMap(profiles[profile])) blocks.push(profiles[profile].display);
    }
  }
  for (const block of blocks) {
    if (!isMap(block)) continue;
    for (const [id, hint] of Object.entries(isMap(block.icons) ? block.icons : {})) {
      if (typeof hint === 'string' && ICON_HINTS.includes(hint)) icons[id] = hint;
    }
    for (const [id, title] of Object.entries(isMap(block.titles) ? block.titles : {})) {
      if (!isTitle(title)) continue;
      titles[id] = title;
      delete asks[id];
    }
    for (const [gate, options] of Object.entries(isMap(block.option_labels) ? block.option_labels : {})) {
      if (!isMap(options)) continue;
      for (const [option, label] of Object.entries(options)) {
        if (!isTitle(label)) continue;
        labels[gate] ??= Object.create(null);
        labels[gate][option] = label;
      }
    }
    for (const [gate, header] of Object.entries(isMap(block.headers) ? block.headers : {})) {
      if (isHeader(header)) headers[gate] = header;
    }
    for (const [gate, ask] of Object.entries(isMap(block.asks) ? block.asks : {})) {
      if (isRevisedAsk(ask)) asks[gate] = ask;
    }
    for (const [gate, ask] of Object.entries(isMap(block.part_asks) ? block.part_asks : {})) {
      if (isPartAsk(ask)) partAsks[gate] = ask;
    }
    for (const [gate, ask] of Object.entries(isMap(block.revised_asks) ? block.revised_asks : {})) {
      if (isRevisedAsk(ask)) revisedAsks[gate] = ask;
    }
    for (const [gate, kind] of Object.entries(isMap(block.gate_kinds) ? block.gate_kinds : {})) {
      if (typeof kind === 'string' && GATE_KINDS.includes(kind)) kinds[gate] = kind;
    }
    for (const [gate, options] of Object.entries(isMap(block.option_outcomes) ? block.option_outcomes : {})) {
      if (!isMap(options)) continue;
      for (const [option, sentenceText] of Object.entries(options)) {
        if (!isOutcome(sentenceText)) continue;
        outcomes[gate] ??= Object.create(null);
        outcomes[gate][option] = sentenceText;
      }
    }
    for (const [gate, entry] of Object.entries(isMap(block.opening_checkpoints) ? block.opening_checkpoints : {})) {
      if (isOpening(entry)) openings[gate] = { ...entry };
    }
    for (const [gate, ref] of Object.entries(isMap(block.subjects) ? block.subjects : {})) {
      if (isSubjectRef(ref)) subjects[gate] = ref;
    }
    if (block.main_result === null) mainResult = [];
    else if (isResultList(block.main_result)) mainResult = [...block.main_result];
  }
  return { icons, titles, option_labels: labels, headers, asks, part_asks: partAsks, revised_asks: revisedAsks, gate_kinds: kinds, main_result: mainResult, option_outcomes: outcomes, opening_checkpoints: openings, subjects };
}

function docOf(source) {
  if (!isMap(source)) return null;
  return isMap(source.doc) ? source.doc : Object.hasOwn(source, 'doc') ? null : source;
}

function isMap(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
