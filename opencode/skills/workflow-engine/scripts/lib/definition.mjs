/**
 * The workflow definition reader.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20: no `fs.glob`, no
 * package resolution, no shebang reliance. A YAML package is a development
 * dependency of the repository's own tooling and is simply absent in a consumer
 * checkout, so the reader is hand-rolled over the narrow subset the shipped
 * workflows and the test fixtures actually use — block maps, block sequences,
 * flow maps, flow sequences, quoted and bare scalars, full-line and inline
 * comments.
 *
 * The design rule that matters is the one about everything else. Anchors,
 * aliases, multi-document streams, block scalars and tags are not "best effort"
 * here: each one stops the read with an error naming the file, the node, the
 * path and the line. A duplicate key is refused under the same rule and for a
 * sharper reason — it is the one construct that would change the graph without
 * looking like an error at all. A reader that guessed at any of them would hand
 * the validator a graph that differs from the one the author wrote, and the
 * whole point of validating a definition before executing it is that no such gap
 * exists.
 *
 * Nothing in this file interprets the grammar. It answers one question — what
 * did the document say — and leaves what the document may say to the validator.
 */

import fs from 'node:fs';

/**
 * The definition format this reader understands. A document declaring a newer
 * one is not an error: the caller degrades, renders what it recognises and
 * keeps going. The constant lives here because the reader is what sees the
 * declaration first.
 */
export const KNOWN_VERSION = 1;

/**
 * Whether a declared version names a format newer than this build reads, and
 * so degrades rather than being judged. Only a whole number above the known
 * one does. Anything else that is not the known version — `"1"` quoted, `1.5`,
 * `0`, a word — is a document claiming the known grammar and misspelling it,
 * and letting it degrade would switch every check off over a typo.
 */
export function isNewerVersion(version) {
  return Number.isInteger(version) && version > KNOWN_VERSION;
}

/**
 * A mapping entry. The key forbids `:` and `#`, so a value that carries a
 * colon — every `skill:` and `workflow:` target does — is not split at the
 * wrong place.
 *
 * A bare key ends on a character that is not blank, and a value starts on one,
 * here and in the patterns below: a run of blanks then belongs to one part
 * only. Were it free to belong to either, one line of a few thousand blanks
 * would hold the reader for minutes.
 */
const ENTRY = /^("(?:[^"\\]|\\.)*"|'[^']*'|[^:#]*[^:#\s])\s*:(?:\s+(\S.*)?)?$/;

/** A block sequence entry, in both its inline and its nested-block forms. */
const SEQUENCE_ENTRY = /^-(?:\s+(\S.*)?)?$/;

/**
 * The two forms of a mapping key at the start of a sequence entry's own text.
 *
 * They exist because `ENTRY` cannot be asked this question. Its bare-key branch
 * is `[^:#]+?`, which happily matches *inside* a double-quoted scalar, so
 * `- "The work: add the column"` reads as a key `"The work` — a prose line
 * turned into a one-entry mapping, or, before the dash form was accepted at
 * all, a refusal on an ordinary quoted string. The quoted branch is tested only
 * when the text actually opens with a quote, and the bare branch only when it
 * opens with none, so a colon inside a scalar can never be mistaken for the
 * separator.
 */
const QUOTED_KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^'])*')\s*:(?:\s|$)/;
const BARE_KEY = /^[^:#"'\s][^:#]*:(?:\s|$)/;

/**
 * Whether a sequence entry's text opens a block mapping on the dash, rather
 * than carrying one inline value. Everything that introduces a scalar or a flow
 * collection answers false here and is read by `parseInline`, which is also
 * where each construct outside the subset raises its own named error — so this
 * predicate never has to reject anything, only classify.
 */
function opensBlockMap(rest) {
  if (rest === undefined) return false;
  const first = rest[0];
  if (first === '{' || first === '[' || first === '&' || first === '*'
    || first === '!' || first === '|' || first === '>') return false;
  return (first === '"' || first === "'") ? QUOTED_KEY.test(rest) : BARE_KEY.test(rest);
}

// ---------------------------------------------------------------------------
// entry points
// ---------------------------------------------------------------------------

/**
 * Read and parse one definition or overlay file. An unreadable file is reported
 * in the same located shape as a malformed one, so a caller has exactly one
 * error vocabulary to render.
 */
export function readDefinition(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return { file, doc: null, errors: [located(file, '', `cannot be read: ${err.message}`)], warnings: [] };
  }
  return parseDefinition(text, file);
}

/**
 * Parse definition text. Returns `{file, doc, errors, warnings}`; on any
 * rejection `doc` is null and `errors` carries exactly one
 * `{file, node, path, message}` entry. Parsing stops at the first rejection
 * because a document that has left the subset cannot be scanned further
 * without guessing.
 */
export function parseDefinition(text, file) {
  try {
    const lines = scanLines(text);
    if (lines.length === 0) return { file, doc: {}, errors: [], warnings: [] };
    if (lines[0].indent !== 0) {
      throw new SubsetError('', lines[0].number, 'the document must begin at column 0');
    }
    const cursor = { lines, at: 0 };
    const doc = parseMap(cursor, 0, '');
    if (cursor.at < lines.length) {
      const line = lines[cursor.at];
      throw new SubsetError('', line.number, `"${line.body}" sits at an indentation no block opened`);
    }
    return { file, doc, errors: [], warnings: [] };
  } catch (err) {
    if (!(err instanceof SubsetError)) throw err;
    return { file, doc: null, errors: [located(file, err.path, err.message)], warnings: [] };
  }
}

/**
 * The node a path sits under, or null for anything outside the node map. The
 * validator reports per node, so the reader hands it that half already
 * extracted rather than making every caller re-derive it from the path.
 */
export function nodeOf(dotted) {
  const parts = String(dotted).split('.');
  return parts.length >= 2 && parts[0] === 'nodes' ? parts[1] : null;
}

function located(file, path, message) {
  return { file, node: nodeOf(path), path, message };
}

/** A construct outside the accepted subset, or a document that contradicts itself. */
class SubsetError extends Error {
  constructor(path, line, message) {
    super(`line ${line}: ${message}`);
    this.path = path;
  }
}

// ---------------------------------------------------------------------------
// the line scanner
// ---------------------------------------------------------------------------

/**
 * Significant lines only, each with its column. Carriage returns are stripped
 * explicitly rather than left to a platform-dependent split: a definition
 * authored on Windows must read identically to its committed LF twin, and a
 * `\r` that survived into a scalar would reach the state writer as a value it
 * is contractually required to refuse.
 */
function scanLines(text) {
  const lines = [];
  const rows = text.split('\n');
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i].replace(/\r$/, '');
    const body = row.trim();
    const number = i + 1;
    if (body === '' || body.startsWith('#')) continue;
    if (row.startsWith('\t') || /^ *\t/.test(row)) {
      throw new SubsetError('', number, 'indentation must be spaces, never tabs');
    }
    if (body === '---' || body === '...' || body.startsWith('--- ')) {
      throw new SubsetError('', number, 'multi-document streams are outside the accepted subset');
    }
    lines.push({ number, indent: row.length - row.trimStart().length, body });
  }
  return lines;
}

// ---------------------------------------------------------------------------
// block structure
// ---------------------------------------------------------------------------

/**
 * A mapping with no prototype. `__proto__` is an ordinary key in YAML and a
 * loaded gun in a plain object literal: assigning it would delete no sibling but
 * would replace the map's prototype, so a document could reshape every node map
 * that inherits from it. A null-prototype map has no such key to hijack.
 */
function emptyMap() {
  return Object.create(null);
}

/**
 * Refuse a key the mapping already carries. Every other out-of-subset construct
 * stops the read; a duplicate key is the one class that would otherwise change
 * the graph in silence — last write wins, and a repeated node id quietly
 * replaces the node above it. The YAML libraries this reader stands in for
 * reject duplicates too, so accepting them would make the two disagree about
 * the same file.
 */
function refuseDuplicate(map, key, path, line) {
  if (Object.hasOwn(map, key)) {
    throw new SubsetError(path, line.number, `the key "${key}" is declared twice in the same mapping`);
  }
}

function parseMap(cursor, indent, path) {
  const map = emptyMap();
  while (cursor.at < cursor.lines.length) {
    const line = cursor.lines[cursor.at];
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new SubsetError(path, line.number, `"${line.body}" is indented past the mapping it belongs to`);
    }
    if (SEQUENCE_ENTRY.test(line.body)) {
      throw new SubsetError(path, line.number, 'a sequence entry where a mapping key was expected');
    }
    const entry = ENTRY.exec(line.body);
    if (!entry) {
      throw new SubsetError(path, line.number, `"${line.body}" is not a "key: value" mapping entry`);
    }
    const key = unquote(entry[1], path, line);
    refuseDuplicate(map, key, path, line);
    const child = path === '' ? key : `${path}.${key}`;
    cursor.at++;
    map[key] = parseValue(cursor, indent, child, entry[2], line);
  }
  return map;
}

function parseSequence(cursor, indent, path) {
  const list = [];
  while (cursor.at < cursor.lines.length) {
    const line = cursor.lines[cursor.at];
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new SubsetError(path, line.number, `"${line.body}" is indented past the sequence it belongs to`);
    }
    const entry = SEQUENCE_ENTRY.exec(line.body);
    if (!entry) break;
    const child = `${path}.${list.length}`;
    // A *block* mapping opened on the dash line — `- decision: …` with the rest
    // of its keys beneath — carries the one indentation rule the rest of this
    // reader does not need: the mapping's column is the dash's, plus whatever
    // separated the dash from the first key. It is accepted because the
    // documents this reader is pointed at use it. The state writer emits it for
    // every object in a list; refusing meant one half of the runtime wrote
    // documents the other half could not read, and the collision guard that
    // reads run state could not tell which chain an unreadable run named.
    //
    // A *flow* collection on the dash — `- {kind: merge_after, ref: d-0139}` —
    // is a different shape entirely: one inline value, no second indentation
    // rule, and `parseInline` already reads it. So is a quoted scalar that
    // happens to carry a colon, which is why the classification goes through
    // `opensBlockMap` rather than through `ENTRY`.
    if (opensBlockMap(entry[1])) {
      const column = line.indent + (line.body.length - entry[1].length);
      // The dash line is rewritten as the mapping's own first line and handed
      // to `parseMap` at that column, so duplicate-key detection and every
      // other mapping rule apply to it exactly as they do anywhere else.
      cursor.lines[cursor.at] = { number: line.number, indent: column, body: entry[1] };
      list.push(parseMap(cursor, column, child));
      continue;
    }
    cursor.at++;
    list.push(parseValue(cursor, indent, child, entry[1], line));
  }
  return list;
}

/**
 * The value of one mapping key or one sequence entry: whatever followed on the
 * same line, or the block indented beneath it, or null when neither is there.
 */
function parseValue(cursor, indent, path, rest, line) {
  const raw = rest === undefined ? '' : stripComment(rest).trim();
  if (raw !== '') return parseInline(raw, path, line);

  const next = cursor.lines[cursor.at];
  if (!next || next.indent <= indent) return null;
  return SEQUENCE_ENTRY.test(next.body)
    ? parseSequence(cursor, next.indent, path)
    : parseMap(cursor, next.indent, path);
}

// ---------------------------------------------------------------------------
// inline values
// ---------------------------------------------------------------------------

function parseInline(raw, path, line) {
  const first = raw[0];
  if (first === '"' || first === "'") return parseQuoted(raw, path, line);
  if (first === '&' || first === '*') {
    throw new SubsetError(path, line.number, 'anchors and aliases are outside the accepted subset');
  }
  if (first === '|' || first === '>') {
    throw new SubsetError(path, line.number, 'block scalars are outside the accepted subset');
  }
  if (first === '!') {
    throw new SubsetError(path, line.number, 'tags are outside the accepted subset');
  }
  if (first === '{') return parseFlowMap(raw, path, line);
  if (first === '[') return parseFlowSequence(raw, path, line);
  return parseBareScalar(raw);
}

/**
 * The escapes a double-quoted scalar may carry. Decoded rather than stripped:
 * `"a\nb"` is a two-line value in YAML, and dropping the backslash would hand
 * the validator the six-character string `anb` — a value the author never wrote.
 * The list is JSON's, because this reader also reads the state files the engine
 * writes, and the engine spells any prose that needs quoting as a JSON string:
 * a control character in a summary arrives as `\b`, `\f` or `\u####`, and a
 * reader that refused those would refuse the run. It is still closed, so an
 * escape outside it stops the read rather than resolving to whatever character
 * happened to follow the backslash. A `\u####` pair spelling a surrogate pair
 * decodes to the one character it spells.
 *
 * Some accepted escapes do produce a value the writer refuses, and that is
 * why `lib/graph.mjs` rejects a decoded newline, return or tab at validate
 * time, however it was spelled. Decoding is the reader's job; deciding the
 * value is runnable is not.
 */
const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '\\': '\\', '"': '"', '/': '/' };

/** A quoted scalar keeps its text exactly, punctuation and `${…}` refs included. */
function parseQuoted(raw, path, line) {
  const quote = raw[0];
  const end = closingQuote(raw, quote);
  if (end !== raw.length - 1) {
    throw new SubsetError(path, line.number, 'a quoted scalar must open and close on one line');
  }
  const body = raw.slice(1, -1);
  if (quote !== '"') return body.replace(/''/g, "'");

  let out = '';
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '\\') {
      out += body[i];
      continue;
    }
    if (body[i + 1] === 'u' && /^[0-9A-Fa-f]{4}$/.test(body.slice(i + 2, i + 6))) {
      out += String.fromCharCode(parseInt(body.slice(i + 2, i + 6), 16));
      i += 5;
      continue;
    }
    const escape = ESCAPES[body[i + 1]];
    if (escape === undefined) {
      throw new SubsetError(path, line.number,
        `"\\${body[i + 1] ?? ''}" is not an escape this reader accepts; the closed list is \\n \\t \\r \\b \\f \\\\ \\" \\/ and \\u followed by four hex digits — write any other character as itself`);
    }
    out += escape;
    i++;
  }
  return out;
}

/**
 * Where the scalar closes. A doubled `''` inside a single-quoted scalar is YAML's
 * own escape for one quote and therefore does not close it — the unquoting half
 * has always handled that form, and refusing to scan past it here is what made
 * the two halves disagree.
 */
function closingQuote(raw, quote) {
  for (let i = 1; i < raw.length; i++) {
    if (quote === '"' && raw[i] === '\\') {
      i++;
      continue;
    }
    if (raw[i] !== quote) continue;
    if (quote === "'" && raw[i + 1] === "'") {
      i++;
      continue;
    }
    return i;
  }
  return -1;
}

function parseFlowMap(raw, path, line) {
  if (!raw.endsWith('}')) {
    throw new SubsetError(path, line.number, 'a flow map must open and close on one line');
  }
  const map = emptyMap();
  for (const part of splitFlow(raw.slice(1, -1), ',')) {
    if (part.trim() === '') continue;
    const pieces = splitFlow(part, ':');
    if (pieces.length < 2) {
      throw new SubsetError(path, line.number, `"${part.trim()}" is not "key: value" inside a flow map`);
    }
    const key = unquote(pieces[0], path, line);
    refuseDuplicate(map, key, path, line);
    const value = pieces.slice(1).join(':').trim();
    map[key] = value === '' ? null : parseInline(value, `${path}.${key}`, line);
  }
  return map;
}

function parseFlowSequence(raw, path, line) {
  if (!raw.endsWith(']')) {
    throw new SubsetError(path, line.number, 'a flow sequence must open and close on one line');
  }
  const list = [];
  for (const part of splitFlow(raw.slice(1, -1), ',')) {
    if (part.trim() === '') continue;
    list.push(parseInline(part.trim(), `${path}.${list.length}`, line));
  }
  return list;
}

/**
 * A bare scalar, with the four resolutions the subset admits. Everything else
 * stays a string — including a target like `skill:quick-plan`, which is exactly
 * why the mapping-entry pattern refuses to split on a colon inside a value.
 */
function parseBareScalar(raw) {
  if (raw === 'null' || raw === '~') return null;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

// ---------------------------------------------------------------------------
// lexical helpers
// ---------------------------------------------------------------------------

/**
 * Drop an inline comment. A `#` counts only at the start or after whitespace,
 * only outside quotes, and only outside a flow construct — so a `#` inside a
 * quoted question or a flow map stays part of the value.
 */
function stripComment(text) {
  let quote = null;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth--;
    else if (ch === '#' && depth === 0 && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i);
  }
  return text;
}

/** Split a flow body on `sep`, honouring nesting and both quote characters. */
function splitFlow(text, sep) {
  const parts = [];
  let quote = null;
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') depth--;
    else if (depth === 0 && ch === sep) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/**
 * A key, unquoted by exactly the rule that unquotes a value.
 *
 * These are the two halves of one quoting rule and they used to disagree: this
 * one stripped the outer pair and stopped, while `parseQuoted` decoded the
 * closed escape list and undid `''` doubling. A file could therefore spell one
 * string two ways and get two different keys out — and `"a\tb"` as a key came
 * back with a literal backslash in it while the same text as a value came back
 * with a tab. One rule, one function.
 */
function unquote(text, path, line) {
  const value = text.trim();
  const quote = value[0];
  if ((quote === '"' || quote === "'") && value.length > 1 && value.endsWith(quote)) {
    return parseQuoted(value, path, line);
  }
  return value;
}
