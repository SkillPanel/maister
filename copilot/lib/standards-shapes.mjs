/**
 * The candidate store's contract, and the exact rule edits': the store's
 * folder, a candidate file's keys, the closing record each state leaves, the
 * queue's document, every verb of the store's script with its flags and the
 * text of its refusals, the decisions file a caller hands in and the report on
 * it, and the edits file with the report on applying it.
 *
 * Why this module exists. A caller reading the store, a caller handing in a
 * person's decisions or edits, and the two scripts that do the work all need
 * the same names. The scripts (`standards-update/scripts/candidates.mjs`,
 * `docs-manager/scripts/standards.mjs`) take their keys, flags and refusal
 * texts from here, and the plugin's interface file is generated from here, so
 * what a reader diffs between two commits is what the scripts take and write.
 *
 * A declaration is `{type, required}`, and for a map `keys`, for a list
 * `items`, for a closed string `values`, for a value declared beside it `see`
 * — the form of the workflow engine's `interface-shapes.mjs`. `type` is one
 * JSON type, or several joined by `|`: `string`, `boolean`, `integer`,
 * `object`, `array`, `null`.
 *
 * A refusal is a code and a message template; `say` fills a template's
 * `<name>` places. The scripts print the filled text, the interface file
 * carries the template.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

/** A message template with each `<name>` it holds filled from `values`; a name not given stays as written. */
export function say(template, values = {}) {
  return template.replace(/<([a-z]+)>/g, (whole, name) => (Object.hasOwn(values, name) ? String(values[name]) : whole));
}

const text = { type: 'string', required: true };
const optionalText = { type: 'string', required: false };
const nullableText = { type: 'string|null', required: true };
const flag = { type: 'boolean', required: true };
const count = { type: 'integer', required: true };
const strings = { type: 'array', required: true, items: { type: 'string' } };
const listOf = keys => ({ type: 'array', required: true, items: { type: 'object', keys } });
const listSee = see => ({ type: 'array', required: true, items: { type: 'object', see } });
const oneOf = (values, type = 'string') => ({ type, required: true, values });

// ---------------------------------------------------------------------------
// the store and a candidate's file
// ---------------------------------------------------------------------------

/** The project's docs folder, from the project root: where its standards and its other documents are. */
export const DOCS_ROOT = '.maister/docs/';

/**
 * A path from the project root as its parts, or null for any other: forward
 * slashes, no drive and no leading slash, no empty step, `.` or `..`. The one
 * reading of "a path from the project root" a standards file is named by.
 */
export function pathFromRoot(file) {
  if (typeof file !== 'string' || file.startsWith('/') || /^[A-Za-z]:/.test(file) || file.includes('\\')) return null;
  const parts = file.split('/');
  return parts.some(part => part === '' || part === '.' || part === '..') ? null : parts;
}

/** The store's folder, from the project root, and the script whose verbs read and write it, from the plugin root. */
export const STORE_LOCATION = '.maister/standard-candidates';
export const STORE_SCRIPT = 'skills/standards-update/scripts/candidates.mjs';

/** The states a candidate's file holds, and those a report names: `expired` is worked out on read, never stored. */
export const STATES = ['open', 'applied', 'dismissed', 'merged'];
export const REPORTED_STATES = [...STATES, 'expired'];

export const ACTIONS = ['new', 'extend'];
export const GUARDED = ['security', 'data-loss'];

/** One run that met a candidate. */
export const SIGHTING = { run: text, date: text, evidence: text };

/**
 * A candidate's file, its keys in the order they are written: every key before
 * `seen_in` on a line of its own, then one sighting a line.
 */
export const RECORD = {
  id: text,
  label: text,
  line: text,
  action: oneOf(ACTIONS),
  extends: nullableText,
  destination: text,
  guards: oneOf([...GUARDED, null], 'string|null'),
  caught_by: nullableText,
  state: oneOf(STATES),
  closed: { type: 'object|null', required: true, see: 'closed' },
  seen_in: listOf(SIGHTING),
};

/**
 * What `closed` holds, by the state that wrote it, its keys in the order they
 * are written. An applied candidate names the file and the rule it went into
 * and who applied it when the caller said; one applied before those were
 * recorded holds its day alone.
 */
export const CLOSED = {
  applied: { file: optionalText, rule: optionalText, by: optionalText, date: text },
  dismissed: { reason: text, by: text, date: text },
  merged: { into: text, date: text },
};

// ---------------------------------------------------------------------------
// the queue
// ---------------------------------------------------------------------------

/** The flag that adds the closed candidates to `queue --json`. */
export const CLOSED_FLAG = '--closed';

/** One open candidate in the queue. */
export const QUEUE_ENTRY = {
  run: text,
  dir: text,
  date: text,
  id: text,
  label: text,
  rule: text,
  action: oneOf(ACTIONS),
  extends: nullableText,
  destination: text,
  seen_in: strings,
  recommended: flag,
  reason: nullableText,
  caught_by: nullableText,
};

/** How many candidates are closed, by state. */
export const CLOSED_COUNTS = { applied: count, dismissed: count, expired: count, merged: count };

/**
 * A closed candidate's closing record as the queue reports it: every key
 * there, null where its state records none. An expired candidate stores no
 * record, so each is null.
 */
export const CLOSING_RECORD = {
  date: nullableText,
  reason: nullableText,
  by: nullableText,
  into: nullableText,
  file: nullableText,
  rule: nullableText,
};

/** One closed candidate, listed with `--closed`. */
export const CLOSED_ENTRY = {
  run: text,
  dir: text,
  date: text,
  id: text,
  label: text,
  rule: text,
  action: oneOf(ACTIONS),
  extends: nullableText,
  destination: text,
  seen_in: strings,
  caught_by: nullableText,
  state: oneOf(REPORTED_STATES.filter(state => state !== 'open')),
  closed: { type: 'object', required: true, see: 'closing_record' },
};

/** A file the script could not read as it expected, named with what was wrong. */
export const PROBLEM = { path: text, message: text };

/** `queue --json`, and the same with `--closed`. */
export const QUEUE_DOCUMENT = {
  queue: listSee('entry'),
  closed: { type: 'object', required: true, see: 'closed_counts' },
  problems: listOf(PROBLEM),
};
export const QUEUE_DOCUMENT_WITH_CLOSED = { ...QUEUE_DOCUMENT, closed_candidates: listSee('closed_entry') };

// ---------------------------------------------------------------------------
// the decisions file and the report on it
// ---------------------------------------------------------------------------

export const FILE_VERSION = 1;
export const DECISIONS = ['apply', 'dismiss'];

/** One decision a person made about one candidate: `reason` is required for a dismissal. */
export const DECISION = { id: text, decision: oneOf(DECISIONS), by: text, reason: optionalText };

export const DECISIONS_FILE = { version: oneOf([FILE_VERSION], 'integer'), decisions: listOf(DECISION) };

/** A decisions file that cannot be read as one: nothing of it is taken. */
export const DECISIONS_INVALID = {
  'decisions-unreadable': '<path>: could not read the decisions: <error>',
  'decisions-bad-version': '<path>: version is <value>, and version 1 is the one read',
  'decisions-not-a-list': '<path>: decisions is not a list',
  'decisions-unknown-key': '<path>: unknown key <key>; the keys are version and decisions',
  'decision-not-an-object': 'decision <n> is not an object',
  'decision-unknown-key': 'decision <n> has an unknown key <key>; the keys are id, decision, by and reason',
  'decision-missing-field': 'decision <n> has no <fields>',
  'decision-bad-decision': 'decision <n>\'s decision is <value>, not apply or dismiss',
  'decision-no-reason': 'decision <n> dismisses <id> without a reason',
  'decision-duplicate-id': 'decisions <n> and <m> both name <id>',
};

/** A decision the store judges differently: it is left out, and the rest stands. */
export const DECISIONS_LEFT_OUT = {
  'unknown-id': '<id> is not a candidate in the store',
  merged: '<id> is merged into <into>',
  'already-applied': '<id> is already applied',
  'already-dismissed': '<id> is already dismissed',
};

const invalidOf = codes => listOf({ index: { type: 'integer|null', required: true }, code: oneOf(Object.keys(codes)), message: text });

export const DECISIONS_REPORT = {
  ok: flag,
  apply: listOf({
    index: count, id: text, by: text, reason: nullableText, label: text, line: text, rule: text,
    action: oneOf(ACTIONS), extends: nullableText, destination: text, seen_in: strings,
  }),
  dismiss: listOf({ index: count, id: text, by: text, reason: text, label: text }),
  left_out: listOf({ index: count, id: text, decision: oneOf(DECISIONS), code: oneOf(Object.keys(DECISIONS_LEFT_OUT)), message: text }),
  invalid: invalidOf(DECISIONS_INVALID),
  problems: listOf(PROBLEM),
};

// ---------------------------------------------------------------------------
// the store script's verbs
// ---------------------------------------------------------------------------

const NOT_IN_STORE = '<id> is not a candidate in the store';
const ALREADY_APPLIED = '<id> is already applied';
const MERGED = '<id> is merged into <into>';
const DISMISSED = '<id> is dismissed';

/** The flags that take no value. */
export const BARE_FLAGS = ['json', 'all', 'closed'];

/**
 * Each verb with the flags it takes and the refusals it answers with, exit 1
 * and `{ok: false, refused: [<message>, …]}`. `--id` may be given more than
 * once. A verb with no refusal answers every call it can parse.
 */
export const CANDIDATE_VERBS = {
  file: { flags: ['run', 'tasks', 'today'], refusals: { 'run-file-unreadable': 'could not read the candidates: <error>' } },
  close: { flags: ['run', 'tasks', 'today'], refusals: {} },
  queue: { flags: ['tasks', 'skip', 'today', 'json', 'closed'], refusals: {} },
  latest: { flags: ['tasks', 'today'], refusals: {} },
  show: { flags: ['run', 'tasks', 'today'], refusals: {} },
  applied: {
    flags: ['id', 'file', 'rule', 'by', 'tasks', 'today'],
    refusals: {
      'not-in-store': NOT_IN_STORE,
      merged: MERGED,
      'file-outside': '--file takes a path from the project root inside the project, not <value>',
      'file-missing': '<file> is not a file in the project',
      'rule-missing': '<file> holds no rule headed <rule>',
    },
  },
  dismiss: {
    flags: ['id', 'run', 'all', 'reason', 'by', 'tasks', 'today'],
    refusals: { 'not-in-store': NOT_IN_STORE, 'already-applied': ALREADY_APPLIED, merged: MERGED },
  },
  merge: {
    flags: ['into', 'id', 'tasks', 'today'],
    refusals: {
      'not-in-store': NOT_IN_STORE,
      'merge-into-itself': '<id> cannot be merged into itself',
      'already-applied': ALREADY_APPLIED,
      merged: MERGED,
      dismissed: DISMISSED,
      'merge-target-closed': '<closed>, so nothing can be merged into it',
    },
  },
  import: { flags: ['tasks', 'today'], refusals: {} },
  decisions: { flags: ['decisions', 'out', 'tasks', 'today'], refusals: {} },
};

// ---------------------------------------------------------------------------
// exact edits to rules
// ---------------------------------------------------------------------------

/** The script the edits verb belongs to, from the plugin root, the verb, and its flags. */
export const EDITS_SCRIPT = 'skills/docs-manager/scripts/standards.mjs';
export const EDITS_VERB = 'edits';
export const EDITS_FLAGS = ['edits', 'check', 'out', 'root'];

/** The folder an edit's file sits in, from the project root: the project's docs. */
export const EDITS_ROOT = DOCS_ROOT;

/** What an edit does, read from its two texts: both, no `base`, no `text`. */
export const EDIT_KINDS = ['replace', 'add', 'retire'];

/**
 * One exact edit to one rule: `base` is the rule's whole section as the editor
 * read it, null for a new rule; `text` the whole section to write, null to
 * retire the rule.
 */
export const EDIT = {
  file: text,
  rule: text,
  base: { type: 'string|null', required: false },
  text: { type: 'string|null', required: false },
  by: text,
  reason: optionalText,
};

export const EDITS_FILE = { version: oneOf([FILE_VERSION], 'integer'), edits: listOf(EDIT) };

/** An edits file that cannot be read as one: nothing is written. */
export const EDITS_INVALID = {
  'edits-unreadable': '<path>: could not read the edits: <error>',
  'edits-bad-version': '<path>: version is <value>, and version 1 is the one read',
  'edits-not-a-list': '<path>: edits is not a list',
  'edits-unknown-key': '<path>: unknown key <key>; the keys are version and edits',
  'edit-not-an-object': 'edit <n> is not an object',
  'edit-unknown-key': 'edit <n> has an unknown key <key>; the keys are file, rule, base, text, by and reason',
  'edit-missing-field': 'edit <n> has no <fields>',
  'edit-no-text': 'edit <n> has neither base nor text',
  'edit-text-not-a-rule': 'edit <n>\'s <key> is not one rule: it opens with its ### line and holds no other #, ## or ### heading',
  'edit-file-outside': 'edit <n>\'s file <file> is not a path from the project root inside .maister/docs/',
  'edit-duplicate-rule': 'edits <n> and <m> both edit <rule> in <file>',
};

/** An edit that cannot be applied as the file stands: it is reported, and the rest is applied. */
export const EDITS_REFUSED = {
  'edit-base-moved': '<file> "<rule>": the rule no longer reads as the base text the edit was made from; nothing of this edit was written',
  'edit-rule-missing': '<file> holds no rule headed <rule>',
  'edit-rule-ambiguous': '<file> holds more than one rule headed <rule>',
  'edit-rule-exists': '<file> already holds a rule headed <heading>',
  'edit-file-missing': '<file> is not a file in the project',
};

const edited = { index: count, file: text, rule: text, kind: oneOf(EDIT_KINDS), by: text };

export const EDITS_REPORT = {
  ok: flag,
  check: flag,
  applied: listOf({ ...edited, heading: nullableText }),
  refused: listOf({ ...edited, code: oneOf(Object.keys(EDITS_REFUSED)), message: text, current: nullableText }),
  invalid: invalidOf(EDITS_INVALID),
  files: strings,
};

// ---------------------------------------------------------------------------
// reading a handed-in file
// ---------------------------------------------------------------------------

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim() !== '';

/**
 * A handed-in file's document held to its shape: `{version: 1, <list>: [...]}`,
 * each item an object of the declared keys with every required text there.
 * `spec` names the list (`decisions`, `edits`), an item (`decision`, `edit`),
 * the item's declaration and the code table; `given` is the file's path as the
 * caller wrote it. Returns the items that passed, each with its 1-based
 * `index`, and every way the document departs, as `{index, code, message}`.
 */
export function heldToShape(doc, given, { list, item, keys, codes }) {
  const invalid = [];
  const refuse = (index, code, values) => invalid.push({ index, code, message: say(codes[code], { path: given, ...values }) });
  if (!isMap(doc)) {
    refuse(null, `${list}-not-a-list`);
    return { items: [], invalid };
  }
  if (doc.version !== FILE_VERSION) refuse(null, `${list}-bad-version`, { value: doc.version === undefined ? 'missing' : JSON.stringify(doc.version) });
  for (const key of Object.keys(doc)) {
    if (key !== 'version' && key !== list) refuse(null, `${list}-unknown-key`, { key });
  }
  if (!Array.isArray(doc[list])) {
    refuse(null, `${list}-not-a-list`);
    return { items: [], invalid };
  }
  const required = Object.keys(keys).filter(key => keys[key].required && keys[key].type === 'string');
  const items = [];
  doc[list].forEach((entry, at) => {
    const index = at + 1;
    if (!isMap(entry)) {
      refuse(index, `${item}-not-an-object`, { n: index });
      return;
    }
    const before = invalid.length;
    for (const key of Object.keys(entry)) {
      if (!Object.hasOwn(keys, key)) refuse(index, `${item}-unknown-key`, { n: index, key });
    }
    const missing = required.filter(key => !isText(entry[key]));
    if (missing.length) refuse(index, `${item}-missing-field`, { n: index, fields: missing.join(', ') });
    if (invalid.length === before) items.push({ index, entry });
  });
  return { items, invalid };
}
