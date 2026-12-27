/**
 * The shared write primitives.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20. Two things live here
 * and nothing else does: the restricted flow emitter that decides whether a
 * value can be spelled on one line at all, and the publish path — exclusive
 * temp, fsync, rename — that every writer in this plugin uses to put bytes on
 * disk. Both were `state.mjs`'s private helpers until a second writer needed
 * them; this module is that extraction, unchanged in behaviour.
 *
 * Why the emitter refuses rather than escapes. The readers that guard an
 * operator's session parse one-line flow collections with a quote scanner that
 * has no escape awareness and an unquoter that strips only the outer pair. One
 * embedded quote does not produce a slightly wrong line, it produces a line the
 * reader throws on — and a reader that throws is a blocked session, not a
 * cosmetic defect. So a value that cannot be emitted flow-safely is refused,
 * and the refusal carries `where`, the dotted location, because a state file
 * with forty nodes gives a caller no other way to find the offending value.
 * A collection that reader hands back as its own text — a node entry's list of
 * quoted sentences — is not such a value: its quotes delimit its values, and
 * it is written again byte for byte (see `scalar` and `isWholeFlow`).
 * There are two exceptions. Prose — an author's text in a dispatch envelope,
 * which only the definition reader reads: there a double quote is spelled in
 * YAML's single-quoted form rather than refused. And person text — a task
 * description or an input a person typed, in positions only the shared state
 * reader reads, which decodes a double-quoted scalar as JSON: there a value is
 * spelled as a JSON string rather than refused, so nobody is ever pushed to
 * reword what a person wrote (see `scalar`). A third is text a reader other
 * than this plugin's own may parse — a question, an option's label — which is
 * always quoted, whatever it holds (`quotedText`, and the `quoted` and
 * `textKeys` options that reach it).
 *
 * Why the publish path is exclusive and self-healing. The temp names are fixed
 * per writer, so exclusivity has to come from the open rather than a unique
 * name, and recovery from a process killed between the open and the rename has
 * to be in band — otherwise that one killed process becomes a permanent
 * refusal. Hence `STALE_TEMP_MS`.
 *
 * Why the refusal codes are injected. Every caller owns a closed refusal
 * vocabulary of its own — `state-unwritable` and `state-temp-exists` for the
 * state writer, `umbrella-unwritable` and `umbrella-temp-exists` for the
 * umbrella writer — and those names are what the operator-facing reports are
 * written against. A shared primitive that emitted one shared code would
 * collapse those vocabularies into one, so `commit` and `openTemp` take the
 * caller's names in through `codes` and `claimLock` through `code`. The one
 * code spelled here is `value-not-flow-safe`, which is shared on purpose: it
 * names a property of the value, not of the writer that met it.
 */

import fs from 'node:fs';
import path from 'node:path';

/**
 * A refusal: the input cannot be written safely. A caller turns it into exit 1,
 * and by the time one is thrown nothing on disk has changed.
 */
export class Refusal extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

/** Scalars that YAML would read as something other than a string. */
const RESERVED = /^(?:true|false|yes|no|on|off|null|~)$/i;
const NUMBERISH = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;

/**
 * What may appear between flow punctuation without quotes. Note what it
 * excludes: `:` and `\`, which is why an absolute Windows path is always
 * quoted. A bare `C:\Users\x` would split the entry at the colon.
 */
const BARE_FLOW = /^[A-Za-z0-9._/-]+$/;

/** A key in a flow-map position. Emitted raw between the braces. */
const FLOW_KEY = /^[A-Za-z0-9._-]+$/;

/**
 * One value in a flow position, without recursing into collections.
 *
 * `where` is the dotted location the refusal reports. It is optional only so
 * that a caller emitting a lone value need not invent one; every caller inside
 * a document supplies it, and `flow` extends it key by key on the way down.
 */
export function scalar(value, where = 'the value', { prose = false, text: personText = false, quoted = false } = {}) {
  if (value === undefined || value === null) return 'null';
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Refusal('value-not-flow-safe', `${where} is not a finite number`);
    return String(value);
  }

  const text = String(value);
  // Text a person reads in a file another program parses — a question, an
  // option's label, its description — is always quoted and never refused:
  // nothing it holds can then read as a collection, a number, a comment or a
  // second key, in this plugin's reader or in a YAML parser.
  if (quoted) return quotedText(text);
  // A person's own words — a task description, a research question, any input
  // a person typed — are stored as written and never refused: a refusal there
  // invites whoever holds the text to reword it. These positions are read only
  // by the shared state reader, which decodes a double-quoted scalar as JSON,
  // so a value the rules below would refuse or misread (a quote, a line break
  // or another control character, or a sentence that opens like a flow
  // collection) takes the JSON spelling: one line, a valid YAML double-quoted
  // scalar, read back byte for byte (`quotedText`). Every other value keeps
  // the bytes the rules below give it.
  if (personText && (/["\u0000-\u001f\u007f\u2028\u2029]/.test(text) || /^[[{]/.test(text))) {
    return quotedText(text);
  }
  const unreadable = () => new Refusal('value-not-flow-safe',
    `${where} carries a quote, a newline or a carriage return, which the one-line reader cannot parse`);
  if (/[\n\r]/.test(text)) throw unreadable();
  // A value already spelled as one whole flow collection is passed through:
  // this is how a `needs`, a `values` or a list of sentences read back out of
  // an existing entry keeps its own bytes instead of being re-quoted into a
  // scalar — the one-line reader hands a nested collection back as its text.
  // It is judged ahead of the quote rule below, because the quotes inside such
  // a collection are its values' own delimiters: judged after it, an entry
  // that held a list of quoted sentences could be written once and never
  // again. Text that only opens like a collection — `{name, version} as the
  // key`, `[UI] Rename` — is text, and takes the rules below.
  if (!prose && isWholeFlow(text)) return text;
  if (!prose && text.includes('"')) throw unreadable();
  // Prose is the text an author wrote — a dispatch's statement, a node's
  // `with:` arguments — in a document only the definition reader reads, which
  // decodes YAML's single-quoted form, doubled quote included. There a double
  // quote is ordinary punctuation, and refusing it would refuse at dispatch a
  // chain `validate` already passed, because the definition the text came from
  // spelled it legally. So prose takes the single-quoted spelling whenever a
  // double quote is in it. Prose is also never a pre-spelled flow collection:
  // `[UI] Rename the button` is a sentence, and passing it through raw would
  // read back as a list.
  if (prose && text.includes('"')) return `'${text.replace(/'/g, "''")}'`;
  if (BARE_FLOW.test(text) && !RESERVED.test(text) && !NUMBERISH.test(text)) return text;
  // Once a backslash is in the value the quoting style stops being cosmetic.
  // A double-quoted YAML scalar gives the backslash meaning, so `"C:\Users\x"`
  // — the shape `driver.cwd` takes on Windows — is not a path, it is
  // `BAD_DQ_ESCAPE`: no YAML reader parses that line at all.
  // Escaping it as `"C:\\Users\\x"` fixes the YAML readers and breaks the
  // ones this module exists to serve, because `state.mjs`'s scanner and
  // `state-scan.mjs`'s unquoter strip the outer pair and decode nothing, so they
  // would hand a caller a cwd with every separator doubled.
  //
  // A single-quoted scalar is the one spelling both sides read alike: YAML
  // gives the backslash no meaning inside single quotes, and stripping the
  // outer pair is the correct decode. Only `'` is special, and it doubles.
  // Reached solely when a backslash is present, so every other value — the
  // whole of what the writers emit today — keeps its double-quoted bytes.
  if (text.includes('\\')) return `'${text.replace(/'/g, "''")}'`;
  return `"${text}"`;
}

/**
 * A text value as every YAML file this plugin writes spells it when it is
 * quoted: a double-quoted scalar on one line, which is a JSON string literal
 * too, so a YAML parser, `JSON.parse` and this plugin's own readers all decode
 * it to the same text. It is the one quoting function: a writer decides only
 * whether a value is quoted, never how.
 *
 * A quote inside the text is written `\u0022`, never `\"`, so the only quotes
 * on the line are the two delimiters, whichever way a reader finds where the
 * value ends: one that toggles on every `"` would end it early at an odd count
 * of `\"`, lose the keys after it and cut the line at the next ` #`. The
 * pattern walks escapes in pairs, so the backslash of a `\\` is never read as
 * the start of a `\"`. `JSON.stringify` already escapes a line break and every
 * other control character below a space; DEL, the C1 controls, U+2028, U+2029,
 * the byte order mark and the two noncharacters after it are escaped here,
 * since a YAML reader breaks a line at some and refuses others raw. Every
 * other character stays as written, so the file stays readable.
 */
export function quotedText(text) {
  return JSON.stringify(String(text)).replace(/\\(.)|[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g, (match, escaped) => {
    if (escaped === undefined) return `\\u${match.charCodeAt(0).toString(16).padStart(4, '0')}`;
    return escaped === '"' ? '\\u0022' : match;
  });
}

/**
 * A string as a JSON string literal on one line, with U+2028 and U+2029
 * escaped as well: `JSON.stringify` leaves them raw, and a reader that splits
 * lines with a multiline regex, or a YAML 1.1 parser, takes either for a line
 * break. `JSON.parse` reads it back exactly.
 */
export function jsonString(text) {
  return JSON.stringify(String(text)).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * A whole nested value as a single-line flow map or sequence.
 *
 * The second argument is not decoration. `where` is what makes a
 * `value-not-flow-safe` message locatable in a document the caller did not
 * write by hand, and it is threaded through every level, so a refusal names
 * `nodes.build.session.dir` rather than "a value somewhere".
 *
 * `textKeys` names the keys of a map whose values are a person's reading text
 * — an option's label and description: every string under one is quoted
 * (`quoted`), while the keys beside it, an id or an effect, keep the strict
 * form and its refusals.
 */
export function flow(value, where, options = {}) {
  if (Array.isArray(value)) return `[${value.map(item => flow(item, where, options)).join(', ')}]`;
  if (isPlainObject(value)) {
    const textKeys = Array.isArray(options.textKeys) ? options.textKeys : [];
    const parts = Object.entries(value).map(([key, item]) => {
      assertFlowKey(key, where);
      const inner = textKeys.includes(key) ? { ...options, quoted: true } : options;
      return `${key}: ${flow(item, `${where}.${key}`, inner)}`;
    });
    return `{${parts.join(', ')}}`;
  }
  return scalar(value, where, options);
}

/**
 * A key in a flow-map position — a nested map inside a value, and a field name
 * inside an entry. Both are emitted raw between the braces, so both obey the
 * one rule. Reported as `value-not-flow-safe` because that is the code callers
 * already tell apart from a fault in the file itself.
 */
function assertFlowKey(key, where) {
  if (!FLOW_KEY.test(key)) {
    throw new Refusal('value-not-flow-safe',
      `${where}.${JSON.stringify(String(key))} is not a usable flow-map key`);
  }
}

/**
 * Is this text one whole flow collection: it opens with a bracket and that
 * bracket closes on its last character? Text that goes on after its first
 * collection closes is not one. Brackets inside a quoted value are not
 * counted; as in YAML, a quote opens one only where a key or a value starts,
 * so an apostrophe inside a word is a letter; a double-quoted value's
 * backslash escapes the character after it, and a single-quoted value's
 * doubled quote is one quote.
 *
 * A double quote is held to more, since the one-line reader opens a quoted
 * value at every one it meets: it may only delimit a whole value. One inside
 * a word, or a closing one with anything but a separator after it, makes the
 * text not a collection, so it goes on to the rule that refuses a quote.
 */
function isWholeFlow(text) {
  if (!/^[[{]/.test(text)) return false;
  let depth = 0;
  let quote = null;
  let opening = true;
  // A double-quoted value has just closed: only a separator may follow it.
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if ((quote === '"' && ch === '\\') || (quote === "'" && ch === "'" && text[i + 1] === "'")) i++;
      else if (ch === quote) {
        closed = quote === '"';
        quote = null;
      }
      continue;
    }
    if (ch === ' ' || ch === '\t') continue;
    if (closed && !',:]}'.includes(ch)) return false;
    closed = false;
    if (opening && (ch === '"' || ch === "'")) quote = ch;
    else if (ch === '"') return false;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return i === text.length - 1;
    }
    opening = ch === '{' || ch === '[' || ch === ',' || ch === ':';
  }
  return false;
}

/**
 * How old a temp file has to be before it is a crashed writer's leftover
 * rather than a live writer's working file. A write is a whole-file
 * `writeFileSync`, one `fsync` and a rename — milliseconds — so a minute is
 * three orders of magnitude past any writer that is still running. Exported so
 * every caller documents the same number instead of restating it.
 */
export const STALE_TEMP_MS = 60_000;

/** How long Windows may refuse to replace a file that another process has open. */
const OPEN_ELSEWHERE_MS = 2_000;

/**
 * Rename `from` over `to`. Windows refuses that while another process has `to`
 * open, if only to read it, and a reader or a virus scanner is done in a
 * moment: there the rename is tried again for up to `wait` milliseconds before
 * its error is thrown. Elsewhere, and for any other error, it is thrown at once.
 */
export function replaceFile(from, to, { platform = process.platform, rename = fs.renameSync, wait = OPEN_ELSEWHERE_MS } = {}) {
  const start = performance.now();
  for (;;) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      if (platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code) || performance.now() - start >= wait) throw err;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 + Math.random() * 30);
  }
}

/**
 * One whole-file write, temp-then-rename, under a name the caller chooses.
 *
 * `codes` names the two refusals this may throw — `{unwritable, tempExists}` —
 * so each caller keeps its own prefix. `tmp` is passed rather than derived
 * because the temp names are fixed and differ per writer.
 *
 * `target` is used verbatim in the refusal messages and resolved only for the
 * rename, so a caller that reports a path back to an operator reports the path
 * that operator supplied.
 */
export function commit({ target, text, tmp, codes }) {
  const resolved = path.resolve(target);

  // The parent creation is inside the mapped region, not before it. A regular
  // file sitting where the parent directory belongs makes `mkdirSync` throw
  // `ENOTDIR`/`EEXIST`, and outside the region that escapes as a raw Error —
  // which every entry point spells as exit 2, "the tooling failed, nothing
  // ran". It is not a tooling fault: the caller named a path that cannot hold
  // a file, which is a rejected input, so it takes `codes.unwritable` like
  // every other way this target cannot be written.
  //
  // Exclusive, with a stale leftover reclaimed rather than refused forever —
  // see `openTemp`, which carries the reasoning and the age rule.
  let fd;
  try {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fd = openTemp({ tmp, codes });
  } catch (err) {
    if (err instanceof Refusal) throw err;
    throw new Refusal(codes.unwritable, `${target} could not be written: ${err.message}`);
  }

  try {
    fs.writeFileSync(fd, text, 'utf8');
    // The rename is atomic against a concurrent reader; without this it is not
    // atomic against a crash, which is the case the docstring claims.
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    replaceFile(tmp, resolved);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // The descriptor is being abandoned either way.
      }
    }
    // Only the temp this call created is removed — never one another writer holds.
    fs.rmSync(tmp, { force: true });
    throw new Refusal(codes.unwritable, `${target} could not be written: ${err.message}`);
  }
}

/**
 * The exclusive open, with the recovery that makes it survivable.
 *
 * A temp younger than `STALE_TEMP_MS` belongs to a live writer and is never
 * touched; an older one is a leftover and is reclaimed. That is safe because
 * publishing is one rename of a whole, fsynced file: nothing reads the temp,
 * and no write is ever partially applied from it.
 *
 * A temp whose mtime is in the *future* is stale too. Age was a subtraction, so
 * a future mtime gave a negative age, a negative age is never `>=` the
 * threshold, and the resource was wedged forever behind a refusal that says to
 * wait a minute — with no `--reclaim` and no TTL override. The triggers are
 * ordinary: NTP stepping the clock back, a network filesystem whose server
 * clock runs ahead, a backup restore that preserves mtimes. A live writer holds
 * its temp for milliseconds and cannot have stamped it a minute ahead, so
 * treating that as a leftover reclaims exactly the files no writer holds.
 *
 * The guidance in the refusal names waiting and retrying rather than deleting.
 *
 * Anything other than `EEXIST` is rethrown raw: it is a fault in the
 * filesystem rather than contention, and `commit` is the layer that decides
 * what to call it.
 */
export function openTemp({ tmp, codes }) {
  try {
    return fs.openSync(tmp, 'wx');
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    let age;
    try {
      // Distance from now, in either direction: a temp stamped in the future is
      // as certainly not held by a live writer as one stamped an hour ago.
      age = Math.abs(Date.now() - fs.statSync(tmp).mtimeMs);
    } catch {
      // It vanished between the open and the stat: the writer that held it
      // finished. Take the retry, and let a second EEXIST refuse normally.
      age = 0;
    }
    if (age < STALE_TEMP_MS) {
      throw new Refusal(codes.tempExists,
        `${tmp} already exists and is less than a minute old, so another writer holds it — a write takes milliseconds. Nothing was written; run the same write again in a minute, and if the temp is still there it is a crashed writer's leftover and this write reclaims it.`);
    }
    fs.rmSync(tmp, { force: true });
    try {
      return fs.openSync(tmp, 'wx');
    } catch (retry) {
      if (retry.code !== 'EEXIST') throw retry;
      throw new Refusal(codes.tempExists,
        `${tmp} was reclaimed as stale and immediately taken by another writer. Nothing was written; run the same write again.`);
    }
  }
}

/**
 * `openTemp` in its lock role — the repo's only locking primitive.
 *
 * A lock is the same exclusive open as a temp, held for a critical section
 * instead of for a write, so it inherits the same stale reclamation: a holder
 * that died leaves a file, and a minute later the next caller takes it rather
 * than finding the resource locked forever. The single `code` is what a caller
 * reports on contention; there is only one because a lock has no second
 * failure mode worth a separate name.
 *
 * Returns the release function. Releasing twice is not an error — a caller
 * releasing in a `finally` after an early release should not turn a handled
 * failure into an unhandled one.
 */
export function claimLock(lockPath, { code, unwritable = code }) {
  // Mapped for the same reason `commit`'s is: a regular file where the lock's
  // parent directory belongs makes `mkdirSync` throw, and unmapped that is a
  // raw Error, which every entry point spells as exit 2 — "nothing ran" — for
  // an input the caller named. `lockPath` is used unresolved so the message
  // names the path the caller passed, which is what `openTemp`'s own refusals
  // do with it.
  //
  // It is reported under `unwritable`, not `code`: a directory that cannot be
  // created is a filesystem fault, and `code` is the caller's *contention*
  // name, whose recovery — wait, re-issue, a leftover older than a minute is
  // reclaimed — is wrong in all three clauses for a permissions fault. A
  // caller that has only one name may still pass one; the default keeps the
  // old spelling for it rather than inventing a code it does not own.
  try {
    fs.mkdirSync(path.dirname(path.resolve(lockPath)), { recursive: true });
  } catch (err) {
    throw new Refusal(unwritable, `${lockPath} could not be locked: ${err.message}`);
  }
  const fd = openTemp({ tmp: lockPath, codes: { unwritable, tempExists: code } });
  fs.closeSync(fd);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    fs.rmSync(lockPath, { force: true });
  };
}

/**
 * The timestamp — whole seconds, UTC, never midnight.
 *
 * In the first second of a UTC day it reads one second later. Midnight to the
 * second is the mark of a date somebody formatted, and the state writer refuses
 * it as a marker's `since`, so a request made in that second would be refused.
 * The times stay in order: that second and the next read the same.
 *
 * One expression, so every timestamp this plugin writes is spelled the same way.
 * An earlier spelling, `state.mjs`'s deleted `timestamp()`, produced the same
 * bytes from a different expression (`toISOString().slice(0, 19)` plus a `Z`)
 * — equivalent then, but for that second. Recorded here so a reviewer checking "behaviour
 * unchanged" across that deletion does not have to re-derive it.
 */
export function stamp() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z').replace('T00:00:00Z', 'T00:00:01Z');
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
