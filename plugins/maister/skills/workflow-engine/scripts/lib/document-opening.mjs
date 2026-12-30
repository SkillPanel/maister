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
 *   `choices`   the lines marked as a choice and well formed, wherever they
 *               stand, each `{text, tag, question, ways, choice}`, with
 *               `leaning` or `leaningFault` as `parseChoice` reads one, and
 *               `kept` for one under a heading of what was asked or decided;
 *   `malformed` those marked but not well formed, each `{text, tag, reason}`;
 *   `items`     every other item under `Open Questions / Risks`, each `{text, first}`.
 *
 * It reads nothing from a disk and changes nothing: the check on a document, the
 * lift of a marked choice into the record and a driver's request all ask it, so
 * they read one document one way, and none of them says where a choice may
 * stand. A heading inside a code block is no heading.
 */

import { CHOICE_FORM, choiceKey, choiceName, firstSentence, markedChoice, markedQuestion, oneLine } from './items.mjs';
import { BREAK, readMarkdown } from './markdown.mjs';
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

/** A heading over what was asked or decided, and the words that say it is still open after all. */
const PAST_HEADING = /\b(?:decisions?|decided|asked|answered|answers|settled|chosen|resolved|history)\b/i;
const OPEN_HEADING = /\b(?:open|not|no|un\w+|yet|still|pending|needed|to)\b/i;

/** A question that is only a placeholder, `<question>?` or `[question]?`: a template shows the form and asks nothing. */
const PLACEHOLDER = /^(?:<[^<>]+>|\[[^\][]+\])\??$/;

/** Whether a marked text, up to its ways, ends as a question does. */
const ASKS = text => /[?？؟]["'’”)\]*_]*$/.test(text.split(CHANGE_ARROW)[0]);

/** `text` as a choice a line marks, or null for one that is not marked or only shows the form. */
function markedLine(text) {
  const marked = markedChoice(text);
  return marked === null || PLACEHOLDER.test(marked.question ?? '') ? null : marked;
}

/**
 * The texts of `blocks` a choice may be marked in, in document order: each
 * paragraph and each list item, nested ones too, cut before every line that
 * opens with the mark. Code, quotations and tables hold none, and neither does
 * a comment. Each is `{text, heading, item}`: the nearest heading's text, and
 * whether it opens an item of the outermost list.
 */
function textsOf(blocks) {
  const texts = [];
  let heading = '';
  const cut = (paragraphs, item) => {
    const parts = [[]];
    for (const line of paragraphs.join('\n').replaceAll(BREAK, '').replace(/<!--[\s\S]*?(?:-->|$)/g, '').split('\n')) {
      if (markedLine(oneLine(line)) !== null && parts.at(-1).length > 0) parts.push([]);
      parts.at(-1).push(line);
    }
    parts.map(lines => oneLine(lines.join(' '))).forEach((text, at) => {
      if (text !== '') texts.push({ text, heading, item: item && at === 0 });
    });
  };
  const walk = (list, depth) => {
    for (const block of list) {
      if (block.type === 'heading') heading = block.text;
      else if (block.type === 'paragraph') cut([block.text], false);
      else if (block.type === 'list') {
        for (const { blocks: held } of block.items) {
          cut(held.filter(each => each.type === 'paragraph').map(each => each.text), depth === 0);
          walk(held.filter(each => each.type !== 'paragraph'), depth + 1);
        }
      }
    }
  };
  walk(blocks, 0);
  return texts;
}

/**
 * What a document leaves open: its marked choices, those that do not read as
 * one, and the other open items. An item of `Open Questions / Risks` that is
 * marked is always told of when it does not read; a line anywhere else only
 * when it asks a question, since "Your choice: nothing is left to choose." asks
 * none. A question marked in several places is one choice: the open items'
 * wording stands, then one that is not `kept`.
 */
function openItemsOf(preamble, sections) {
  const items = [];
  const found = [];
  const open = sections.find(each => sameHeading(each.heading.text, 'Open Questions / Risks'));
  for (const section of [{ blocks: preamble }, ...sections]) {
    const own = section === open;
    for (const { text, heading, item } of textsOf([...(section.heading ? [section.heading] : []), ...section.blocks])) {
      const marked = markedLine(text);
      if (marked === null) {
        if (own && item) items.push({ text, first: firstSentence(text) });
        continue;
      }
      const kept = !own && PAST_HEADING.test(heading) && !OPEN_HEADING.test(heading);
      const rank = own ? 0 : kept ? 2 : 1;
      if (marked.malformed) {
        const question = markedQuestion({ risk: text });
        if ((own && item) || ASKS(text)) found.push({ rank, name: question === null ? null : choiceName(question), malformed: { text, tag: marked.tag, reason: marked.malformed } });
        continue;
      }
      const name = choiceName(marked.question);
      found.push({ rank, name, choice: { text, tag: marked.tag, question: marked.question, ways: marked.ways, choice: name,
        ...(marked.leaning ? { leaning: marked.leaning } : {}), ...(marked.leaningFault ? { leaningFault: marked.leaningFault } : {}), ...(kept ? { kept } : {}) } });
    }
  }
  // The open items are taken as they stand; a copy elsewhere gives way to them, to a readable one and to one before it.
  const better = (one, other) => one.rank - other.rank || Number(!one.choice) - Number(!other.choice);
  const stands = found.filter((each, at) => each.rank === 0 || each.name === null || !found.some((other, before) => {
    if (other === each || other.name !== each.name) return false;
    const order = better(other, each);
    return order < 0 || (order === 0 && before < at);
  }));
  return { choices: stands.flatMap(each => each.choice ?? []), malformed: stands.flatMap(each => each.malformed ?? []), items };
}

export function readDocument(text) {
  const { preamble, sections } = sectionsOf(readMarkdown(text));
  return { ...openingOf(sections), ...openItemsOf(preamble, sections) };
}

// ---------------------------------------------------------------------------
// The check on a document: what keeps its opening and its open items from
// reading plainly. Each fault is a small named test; nothing here reads a disk.

/** The extensions of source and markup files: a word ending in one names a file. */
const CODE_EXTENSIONS = ['mjs', 'cjs', 'js', 'jsx', 'ts', 'tsx', 'py', 'java', 'sql', 'sh', 'css', 'scss', 'html', 'md', 'json', 'yml', 'yaml', 'toml', 'xml', 'rb', 'go', 'rs', 'php'];
const CODE_EXTENSION = new RegExp(`\\.(?:${CODE_EXTENSIONS.join('|')})$`, 'i');

/** A folder name that makes any two-part word a path, and those that do only in a longer one. */
const PATH_PARTS = ['src', 'lib', 'scripts', 'packages', 'bin', 'dist'];
const DEEP_PATH_PARTS = ['test', 'tests', 'docs'];

/** What may stand in brackets straight after a word without making it a call: an ending. */
const WORD_ENDINGS = new Set(['s', 'es', 'ies', 'ren', 'ed', 'd', 'ing', 'en', 'er', 'ers', 'r', "'s"]);

/** A web address, a mail address and a domain name: never code, whatever they hold. */
const WEB_ADDRESS = /\b(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|app|co|edu|gov)\b(?:\/\S*)?/g;

/** The one word the sentence opens with when it opens with yes, no or mostly, as the writer spelled it. */
const BAD_OPENING = /^(?:\*\*|__|\*|_)*(yes|no|mostly)(?![\p{L}\p{N}_'’-])/iu;

/** A word with a slash is a path when a rule of the specification says so. */
function isPath(word) {
  if (/^(?:\.\.?\/|~\/)/.test(word) || /^\/[^\s/]+\/\S/.test(word)) return true;
  const parts = word.split('/').filter(Boolean);
  if (parts.length < 2) return false;
  if (CODE_EXTENSION.test(parts[parts.length - 1])) return true;
  if (parts.some(part => PATH_PARTS.includes(part))) return true;
  return parts.length >= 3 && parts.some(part => DEEP_PATH_PARTS.includes(part));
}

/** Whether one word, its edge marks off, names code. */
function namesCode(word) {
  if (/[A-Za-z0-9]_[A-Za-z0-9]/.test(word)) return true;
  if (word.includes('/')) return isPath(word);
  if (/^[A-Z][\w-]*\.js$/.test(word)) return false;
  if (CODE_EXTENSION.test(word) && /^[\w.-]*\w\.\w+$/.test(word)) return true;
  return /^[a-z]{2,}[A-Z][a-z]/.test(word);
}

/** The names of code in a sentence, in the order they stand, at most `max`. */
export function codeNames(sentence, max = 3) {
  const spans = [];
  let text = String(sentence).replace(/`+([^`]+)`+/g, (_, inner) => {
    spans.push(inner.trim());
    return ` \u0000${spans.length - 1}\u0000 `;
  });
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(WEB_ADDRESS, ' ');
  const names = [];
  const add = name => { if (!names.includes(name)) names.push(name); };
  const token = /\S+/g;
  let match;
  while ((match = token.exec(text)) !== null) {
    const raw = match[0];
    const span = /^\W*\u0000(\d+)\u0000/.exec(raw);
    if (span) { add(spans[Number(span[1])]); continue; }
    const lead = raw.replace(/^["'“”‘’*_]+/, '');
    const call = /^([\p{L}\p{N}_$.]{2,})\(/u.exec(lead);
    if (call) {
      const start = match.index + raw.length - lead.length;
      let depth = 0;
      let end = -1;
      for (let at = start + call[1].length; at < text.length; at++) {
        if (text[at] === '(') depth++;
        else if (text[at] === ')' && --depth === 0) { end = at; break; }
      }
      const inner = end < 0 ? '' : text.slice(start + call[1].length + 1, end);
      if (end >= 0) token.lastIndex = end + 1;
      if (!WORD_ENDINGS.has(inner.toLowerCase())) { add(end < 0 ? lead : text.slice(start, end + 1)); continue; }
      if (namesCode(call[1])) add(call[1]);
      continue;
    }
    const core = raw.replace(/^[\s"'“”‘’*_([{]+/, '').replace(/[\s"'“”‘’.,;:!?*_)\]}]+$/, '');
    if (core !== '' && namesCode(core)) add(core);
  }
  return names.slice(0, max);
}

/** The faults of a document's opening, each as the sentence the warning carries. */
export function openingFaults(read) {
  if (read.tldr === null || read.first === null) {
    return ['there is nothing under TL;DR; open with one plain sentence saying what the person gets'];
  }
  const faults = [];
  const bad = BAD_OPENING.exec(read.first);
  if (bad) faults.push(`the TL;DR opens with "${bad[1]}"; open with what the person gets`);
  const names = codeNames(read.first);
  if (names.length) faults.push(`the TL;DR's first sentence names code (${names.join(', ')}); say what the person gets in plain words`);
  return faults;
}

/** The phrases that make an unmarked item read as a choice nobody has made. */
const CHOICE_PHRASES = [
  /\bnot\s+yet\s+(?:been\s+)?chosen\b/i, /\bnot\s+been\s+asked\s+whether\b/i, /\bconfirm\s+at\s+this\s+checkpoint\b/i,
  /\byour\s+call\b/i, /\bup\s+to\s+you\b/i, /\byou\s+decide\b/i, /\bneeds\s+your\s+decision\b/i,
  /\bto\s+be\s+decided\b/i, /\bundecided\b/i, /\btbd\b/i,
];

/** A leading tag the record would give an item, and the words that say an item settled itself. */
const ITEM_TAG = /^(?:\*\*|__)?(open|later|follow-?up|trade-?off|stop|resolved)(?:\*\*|__)?\s*[:—-]\s*/i;
const SETTLED_TAGS = new Set(['later', 'followup', 'tradeoff', 'stop', 'resolved']);
const SAYS_SETTLED = /\b(?:is|was|been|now|already)\s+(?:resolved|answered)\b|\((?:resolved|answered)\)/i;
const CHANGE_ARROW = /\s+(?:→|->)\s+/;

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text, name) => name !== '' && new RegExp(`(?<![\\p{L}\\p{N}-])${escaped(name)}(?![\\p{L}\\p{N}-])`, 'iu').test(text);

/** An item's risk, as `choiceKey` reads two of them alike. */
function riskKey(text) {
  return choiceKey(String(text).split(CHANGE_ARROW)[0]);
}

const alike = (one, other) => one !== '' && other !== '' && (one === other
  || (Math.min(one.length, other.length) >= 12 && (one.includes(other) || other.includes(one))));

/**
 * The faults of a document's open items, as warning sentences. `context` holds
 * what the record knows: `steps`, the steps still to run as `{id, title}`;
 * `recorded`, the texts of the step's risks the record holds as later, follow-up,
 * trade-off, stop or resolved; and `choices`, the run's choices as `runChoices`
 * gives them.
 */
export function itemFaults(read, context = {}) {
  const steps = context.steps ?? [];
  const recorded = (context.recorded ?? []).map(riskKey);
  const choices = context.choices ?? [];
  const faults = [];
  for (const each of read.malformed) faults.push(`"${each.text}" is marked as your choice but ${each.reason}`);
  for (const each of read.choices) {
    const settled = each.kept ? undefined : choices.find(one => one.names?.includes(each.choice) || one.choice === each.choice);
    if (settled?.state === 'answered') faults.push(`it still calls "${each.question}" open, and the answer is "${settled.answer}"`);
  }
  const closed = choices.filter(one => one.state === 'answered' || one.state === 'left-open').map(one => riskKey(one.question));
  for (const item of read.items) {
    const tag = ITEM_TAG.exec(item.text);
    if (tag && (SETTLED_TAGS.has(tag[1].toLowerCase().replace('-', '')))) continue;
    const text = tag ? item.text.slice(tag[0].length) : item.text;
    const first = tag ? firstSentence(text) : item.first;
    const [risk, ...rest] = text.split(CHANGE_ARROW);
    const after = rest.join(' ');
    const asks = /\?["'”’)\]]*$/.test(first) && /\bor\b/i.test(first);
    if (!asks && !CHOICE_PHRASES.some(phrase => phrase.test(text))) continue;
    if (SAYS_SETTLED.test(text)) continue;
    if (after !== '' && steps.some(step => [step.id, step.id.replace(/-/g, ' '), step.title].some(name => name && mentions(after, name)))) continue;
    const key = riskKey(risk);
    if (recorded.some(one => alike(one, key) || alike(one, riskKey(first))) || closed.some(one => alike(one, key))) continue;
    faults.push(`"${first}" reads like a choice nobody has made; write it as "${CHOICE_FORM}", or say which later step settles it`);
  }
  return faults;
}

/** The faults of one document of the given kind, `document` for opening and items, `note` for the opening only. */
export function documentFaults(text, kind, context = {}) {
  const read = readDocument(text);
  return [...openingFaults(read), ...(kind === 'document' ? itemFaults(read, context) : [])];
}

/** One warning line for a document and its faults. */
export function warningLine(file, faults) {
  return `warning: document-opening: ${file}: ${faults.join('; also ')}`;
}

/** The line that follows the warnings, once. */
export const MEND_LINE = 'mend: correct each document named above once, now, or send it once to the agent that wrote it, then go on: it is not checked again and nothing waits on it. Record a choice you mark among that step\'s risks. When a question is printed below, run its ask again: call after the mend and ask what that prints';
