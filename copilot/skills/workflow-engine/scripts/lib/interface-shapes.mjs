/**
 * The shapes this plugin publishes: the driven gate request and the checkpoint
 * it carries, and the result `update-branch` leaves, each key declared once
 * with its type and whether every one of them carries it.
 *
 * Why this module exists. A reader of a gate request — a driver, a cockpit, a
 * validator in another edition — used to keep its own list of the keys a
 * request may hold, and a key added here reached it only when someone noticed.
 * The builders (`requestOf`, `questionRequest`, `buildCheckpoint`,
 * `questionCheckpoint`) take their kinds, their version and the suggestion's
 * keys from here, and the plugin's interface file is generated from here, so
 * the file a reader diffs between two commits is the shape the builders emit.
 * A test holds every builder to it: a key a builder emits that is not declared
 * here fails it.
 *
 * A declaration is `{type, required}`, and for a map `keys`, for a list
 * `items`, for a closed string `values`, for a value described elsewhere `see`.
 * `type` is one JSON type, or several joined by `|`: `string`, `boolean`,
 * `integer`, `object`, `array`, `null`. `required` is true only for a key every
 * request (or checkpoint) of that kind carries.
 *
 * Pure: no I/O. Zero dependencies, Node >= 20.
 */

import { DOCS_ROOT } from '../../../../lib/standards-shapes.mjs';
import { GATE_KINDS, HEADER_MAX } from './display.mjs';
import { RISK_HOLDS, RISK_SETTLERS, RISK_WHYS } from './items.mjs';
import { DEFAULT_PLAN, PLAN_OPTION } from './plan-path.mjs';

/** The version every checkpoint carries, raised when its shape changes in a way a reader must know. */
export const CHECKPOINT_VERSION = 1;

/** The kinds a checkpoint, and the request carrying it, may be: a gate (`held-approval` included), or a node's question set. */
export const CHECKPOINT_KIND = { gate: 'gate', question: 'question' };

/** What a request option does when chosen. */
export const OPTION_EFFECTS = ['continue', 'revise', 'stop'];

const text = { type: 'string', required: true };
const optionalText = { type: 'string', required: false };
const flag = { type: 'boolean', required: true };
const optionalFlag = { type: 'boolean', required: false };
const paths = required => ({ type: 'array', required, items: { type: 'string' } });

/** One suggested note on a revise option: the gate contract's `{label, note, recommended}`. */
export const REQUEST_SUGGESTION = {
  label: text,
  note: text,
  recommended: optionalFlag,
};

/** One option of a request, or of one question of a request's set. */
export const REQUEST_OPTION = {
  id: text,
  label: text,
  effect: { type: 'string', required: true, values: OPTION_EFFECTS },
  description: optionalText,
  recommended: optionalFlag,
  note: optionalFlag,
  suggestions: { type: 'array', required: false, items: { type: 'object', keys: REQUEST_SUGGESTION } },
};

const options = { type: 'array', required: true, items: { type: 'object', keys: REQUEST_OPTION } };

/** A cited line range: whole numbers from 1, `start` <= `end`; one line when they are equal. */
export const REQUEST_CITE_LINES = {
  start: { type: 'integer', required: true },
  end: { type: 'integer', required: true },
};

/** One place a question cites: a repository-relative file, a line range in it, a section anchor without the `#`. */
export const REQUEST_CITE = {
  path: text,
  lines: { type: 'object', required: false, keys: REQUEST_CITE_LINES },
  section: optionalText,
};

const cites = { type: 'array', required: false, items: { type: 'object', keys: REQUEST_CITE } };

/** One drawing of an option: the option's id, a repository-relative file, and its anchor in that file without the `#`. */
export const REQUEST_SKETCH = {
  option: text,
  path: text,
  section: optionalText,
};

/**
 * Who a question is for, when it is not the step's own person: `technical` is
 * a choice that only shapes how the thing is built, for the step's technical
 * person. A question that carries no addressee goes to the step's person.
 */
export const QUESTION_ADDRESSEES = ['technical'];

/**
 * What a question is about, when the task's own text names it, for a driver
 * to route by: `product-scope`, what the product does or who may do it, or
 * `role`, a choice a named role decides. No list of roles is kept.
 */
export const QUESTION_SUBJECT_KINDS = ['product-scope', 'role'];

/** The cap on a subject's `about`: a match key of a few words on one line, never a sentence. */
export const SUBJECT_ABOUT_WORDS = 4;
export const SUBJECT_ABOUT_CHARS = 40;

/**
 * The subject of a question: its kind, and `about`, the words the task's story,
 * spec or prompt uses for it (at most `SUBJECT_ABOUT_WORDS` words and
 * `SUBJECT_ABOUT_CHARS` characters), required for `role`. Never beside an
 * addressee; it adds people to ask and removes none.
 */
export const QUESTION_SUBJECT = {
  kind: { type: 'string', required: true, values: QUESTION_SUBJECT_KINDS },
  about: optionalText,
};

/** The answer a person took back, on a question asked again: shown beside it, never marked or filled in. */
const earlier = { type: 'object', required: false, keys: { answer: text, answered_by: optionalText, at: optionalText } };

/** One question of a `kind: question` request's set. */
export const REQUEST_QUESTION = {
  id: text,
  question: text,
  options,
  multi_select: flag,
  evidence: paths(false),
  cites,
  sketches: { type: 'array', required: false, items: { type: 'object', keys: REQUEST_SKETCH } },
  gallery: optionalText,
  addressee: { type: 'string', required: false, values: QUESTION_ADDRESSEES },
  subject: { type: 'object', required: false, keys: QUESTION_SUBJECT },
  earlier,
};

/** Who asked for a choice to be opened again, as `ask-again` takes it: a terminal sends `words`, a driver the rest; `shown` is what the person had on screen, by choice. */
export const ASK_AGAIN_INPUT = { words: optionalText, asked_by: optionalText, at: optionalText, via: optionalText, actor: { type: 'object', required: false }, shown: { type: 'object', required: false } };

/** What `ask-again` prints for an opening: `opened` false when the same choices were open already, `options` null where none is on record. */
export const ASK_AGAIN_RESULT = {
  ok: flag, opened: flag, node: text, step: text,
  choices: { type: 'array', required: true, items: { type: 'object', keys: { choice: text, question: text, options: { type: 'array|null', required: true }, taken_back: { type: 'object', required: true } } } },
  asked_by: text, asked_at: text,
  built_on: { type: 'array', required: true, items: { type: 'object', keys: { node: text, step: text, documents: paths(true) } } },
  withdrawn: { type: 'object|null', required: true },
};

/** One settled choice of `ask-again`'s list. */
export const ASK_AGAIN_CHOICE = { choice: text, node: text, step: text, question: text, answer: text, settled_by: text, answered_by: { type: 'string|null', required: true }, at: { type: 'string|null', required: true }, can_open: flag, why_not: optionalText };

/** What an entry of the state's `reopened` list records, one word each. */
export const REOPENED_ENTRIES = ['taken_back', 'answered', 'kept', 'stopped'];

/** The request's `context`: the one-line summary, the files to review, and the checkpoint whole. */
export const REQUEST_CONTEXT = {
  summary: text,
  artifacts: paths(true),
  checkpoint: { type: 'object', required: true, see: 'checkpoint' },
  asked_text: optionalText,
};

/** What `asked_text` is, as the interface file says it. */
export const ASKED_TEXT_NOTE = 'context.asked_text is the question with every open point whole, each on a line of its own. The driver takes it from the engine when it asks; it may write ~ for the home folder in it and changes nothing else. It is for the record and not to be shown: a host may withhold risks from a reader, and this repeats them. '
  + 'An answer without unread promises that every point in it was in view of the person who answered: each counts as read from then on. Send unread: true when one was not. '
  + 'A sentence that accepts a risk, typed while the checkpoint still waits, is recorded first, as a decision of the step with the person as its actor and this text as its question, and the answer to the checkpoint after it.';

/** How a sentence that takes an acceptance back is recorded, as the interface file says it. */
export const TAKEN_BACK_NOTE = 'A sentence that takes an acceptance back, "I do not accept the risk that ...", is recorded like one that accepts: as a decision of the step with the person as its actor, under an id of its own, and the answer to the checkpoint after it. Recorded later than that answer it counts too, and opens the risk again.';

/** What a checkpoint says of risks accepted since the one before, as the interface file says it. */
export const ACCEPTED_LINE_NOTE = 'accepted_line is a key of its own of a gate\'s checkpoint, one line of text such as You accepted "..." and "...". It names the risks that could harm somebody and that a person accepted in the steps this checkpoint closes, two at most and the number of the rest; it is absent where there is none, or where check_notes names them already. The engine\'s own question shows it after the count of risks seen before. It tells and asks nothing: the risks stand in risks.tradeoff.';

/** What a check is given of the marked points recorded before it, and how its verdict names one, as the interface file says it. */
export const CHECK_POINTS_NOTE = 'A check\'s review brief holds earlier_points where there are some: {point, risk}, the name and the words of each marked point still open beside the check\'s own issues. An entry of open_points in its verdict names one by point, in place of finding, first or risk, and may say holds, why, settled_by, cause, harm and left of it. The point stays one of its own and open; a cause it shares with others only puts them on one line. A name that is not open, or no longer, is refused, and the verdict is sent again without that entry.';

/**
 * The kind of checkpoint a gate is, as its definition's `display.gate_kinds`
 * declares it (`GATE_KINDS`, `display.mjs`): on the gate's checkpoint and its
 * request, absent when the definition declares none. For routing and labels;
 * nothing that classes a gate reads it.
 */
const gateKind = { type: 'string', required: false, values: GATE_KINDS };

/**
 * Where a reader takes the resolved kinds of every gate from before any gate is
 * asked: for a definition by name and for a run by its state, the verb, the
 * flag that names what is read, and the key of the answer that holds the map.
 */
export const GATE_KINDS_READ = {
  definition: { verb: 'locate', flag: 'name', key: 'gate_kinds' },
  run: { verb: 'locate', flag: 'state', key: 'gate_kinds' },
};

/**
 * What a change offered on a question request reworks, by the declared id its
 * questions read as: a finding set (`<node>-findings`), the decision areas
 * (`convergence-decisions`), or any other marked question set.
 */
export const REWORK_KINDS = { questions: 'questions', decisionAreas: 'decision-areas', findings: 'findings' };

/**
 * A question request's offer of one change to the whole set: present only when
 * every question it asks reads as a declared id its prose marks `rework`, all
 * of one kind, and the round is not the last.
 */
export const REQUEST_REWORK = {
  kind: { type: 'string', required: true, values: Object.values(REWORK_KINDS) },
};

/** One screen a direction is drawn as: its slug in the version, its title, and its page. */
export const REQUEST_DIRECTION_SCREEN = {
  slug: text,
  title: text,
  page: text,
};

/** A direction's clickable version: the version it was made in and its page. */
export const REQUEST_DIRECTION_CLICKABLE = {
  version: text,
  page: text,
};

/**
 * One direction a marking gate offers: its id and title, the one line that
 * tells it apart, whether it is recommended and why, what it changes
 * (`moves`), the screens it is drawn as, and its clickable version when one
 * was made.
 */
export const REQUEST_DIRECTION = {
  id: text,
  title: text,
  line: text,
  recommended: optionalFlag,
  reason: optionalText,
  moves: optionalFlag,
  screens: { type: 'array', required: false, items: { type: 'object', keys: REQUEST_DIRECTION_SCREEN } },
  clickable: { type: 'object', required: false, keys: REQUEST_DIRECTION_CLICKABLE },
};

/**
 * A marking gate's directions, on its request and its checkpoint: the drawn
 * version (null when nothing was drawn) and its gallery, the option ids by role
 * (`mark`, and each drawing round offered and not spent: `more`, `clickable`,
 * `comment`), and the directions.
 */
export const REQUEST_DIRECTIONS = {
  version: { type: 'string|null', required: true },
  gallery: optionalText,
  roles: { type: 'object', required: true },
  list: { type: 'array', required: true, items: { type: 'object', keys: REQUEST_DIRECTION } },
};

const directions = { type: 'object', required: false, keys: REQUEST_DIRECTIONS };

/** One way to answer an open product choice: its id (`way-1`, in the order written), its words, and what it brings. */
export const CHOICE_WAY = { id: text, way: text, brings: optionalText };

const ways = required => ({ type: 'array', required, items: { type: 'object', keys: CHOICE_WAY } });

/**
 * Which way the step that raised an open choice leans to (`way`, the id of one
 * of its ways, with `reason`), or what is missing to lean to one (`missing`).
 */
export const CHOICE_LEANING = { way: optionalText, reason: optionalText, missing: optionalText };

const leaning = { type: 'object', required: false, keys: CHOICE_LEANING };

/** What a leaning is and is not, as the interface file says it. */
export const LEANING_NOTE = 'An open choice may carry leaning: the way its step leans to (way, the id of one of its ways, with reason), or what is missing to lean to one (missing). '
  + 'It is never an answer and never a form default: nothing is selected, marked as recommended or recorded from it, and the choice is still asked. '
  + 'reason and missing are one sentence of at most 120 characters, as guidance: a longer one is recorded whole. Without the key, the step wrote neither.';

/**
 * One open product choice a gate's request asks beside its options: its name
 * across the run, the question, the ways to answer it, the step that raised
 * it, its leaning (`LEANING_NOTE`), and the explanation a person asked for
 * before choosing.
 */
export const REQUEST_CHOICE = {
  choice: text,
  question: text,
  ways: ways(true),
  leaning,
  node: text,
  explanation: optionalText,
};

/**
 * How much of a change's note a checkpoint shows: at most `lines` lines, one
 * point each, of `line_chars` characters. A longer note is recorded whole and
 * the step it sends back is asked all of it; what a checkpoint leaves out is
 * counted there, never dropped in silence.
 */
export const NOTE_LIMITS = { lines: 20, line_chars: 1000 };

/** What a step may reply to one line of a change. */
export const CHANGE_RESULTS = ['done', 'partly', 'not_done'];

/** What a person may have read of a line before its reply changed: a result, or that the step did not say. */
export const NOT_SAID = 'not_said';
const before = { type: 'string', required: false, values: [...CHANGE_RESULTS, NOT_SAID] };

/** How long a reply's reason may run: one or two sentences. */
export const CHANGE_REASON_MAX = 300;

/**
 * Another reply on record to a line, never the line's result: a later step
 * reported less than what stands, or, with `run_again`, a step gave it before
 * it ran again and has said nothing newer. It may stand on a line whose
 * `result` is `done`: the line stays done, and `also` is that step's own
 * statement, `partly` or `not_done`, always with its reason. A reply from a
 * step's current run goes before one from an earlier run.
 */
const also = {
  type: 'object',
  required: false,
  keys: {
    result: { type: 'string', required: true, values: CHANGE_RESULTS },
    reason: optionalText,
    run_again: { type: 'boolean', required: false, values: [true] },
  },
};

/**
 * The replies of the step a change names, on its own summary: one per line of
 * the note, numbered from 1, with a reason for anything but `done`. `gate` and
 * `revision` say which checkpoint's change is answered, `round` and `attempt`
 * which change to the step's question set; the writer sets them, though a later
 * step finishing a line of a checkpoint's change sends its `gate`. It sets
 * `before` too, the result the person last read, on a reply to a question
 * set's change that became another one after a follow-up showed it.
 */
export const SUMMARY_CHANGE_KEYS = {
  change_replies: {
    type: 'array',
    required: false,
    items: {
      type: 'object',
      keys: {
        line: { type: 'integer', required: true },
        result: { type: 'string', required: true, values: CHANGE_RESULTS },
        reason: optionalText,
        before,
        gate: optionalText,
        revision: { type: 'integer', required: false },
        round: { type: 'integer', required: false },
        attempt: { type: 'integer', required: false },
      },
    },
  },
};

/**
 * What the person last asked to change, at a checkpoint or in a whole question
 * set, in the order they wrote it, each line with the step's reply. A line with no `result` is
 * one the step did not speak to. One with `before` belongs to a change a
 * follow-up showed already: it is listed because its reply changed since, and
 * the lines of that change which did not are left out. `asked_more` counts the
 * lines past the limit.
 */
const asked = {
  asked: {
    type: 'array',
    required: false,
    items: {
      type: 'object',
      keys: {
        line: { type: 'integer', required: true },
        text,
        result: { type: 'string', required: false, values: CHANGE_RESULTS },
        reason: optionalText,
        before,
        also,
      },
    },
  },
  asked_more: { type: 'integer', required: false },
};

/**
 * The lines of a change approved at an earlier checkpoint, `gate`, while not
 * done, with what became of each: `before` is the result approved, `result`
 * the reply a later step gave, left out when none reported at least as much.
 * `line` is the line's number in that change. Said at one checkpoint only.
 */
const askedEarlier = {
  asked_earlier: {
    type: 'array',
    required: false,
    items: {
      type: 'object',
      keys: {
        gate: text,
        line: { type: 'integer', required: true },
        text,
        before: { type: 'string', required: true, values: CHANGE_RESULTS },
        result: { type: 'string', required: false, values: CHANGE_RESULTS },
        reason: optionalText,
        also,
      },
    },
  },
};

/**
 * The driven gate request, as `gate-brief --request` returns it. On a gate,
 * `choices` holds the product choices still open, never among `options`.
 */
export const GATE_REQUEST = {
  node: text,
  kind: { type: 'string', required: true, values: Object.values(CHECKPOINT_KIND) },
  gate_kind: gateKind,
  question: text,
  choices: { type: 'array', required: false, items: { type: 'object', keys: REQUEST_CHOICE } },
  ...asked,
  ...askedEarlier,
  context: { type: 'object', required: true, keys: REQUEST_CONTEXT },
  options,
  multi_select: flag,
  evidence: paths(false),
  cites,
  questions: { type: 'array', required: false, items: { type: 'object', keys: REQUEST_QUESTION } },
  // The run's autonomy ceiling, a gate's only: the ask levels of policy.mjs.
  ceiling: { type: 'string', required: false, values: ['approve', 'advice', 'decide'] },
  triage: { type: 'object', required: false, see: 'gate_triage' },
  round: { type: 'integer', required: false },
  rework: { type: 'object', required: false, keys: REQUEST_REWORK },
  directions,
};

/** One pin of a mark: the screen's slug in the marked version, the words, and where on the screen. */
export const MARK_PIN = {
  screen: text,
  words: text,
  spot: optionalText,
};

/**
 * The mark a marking continue is answered with: the version the direction was
 * seen in (null when nothing was drawn), the direction's id, and the pins and
 * one-line remarks given with it. Who marked is the answer's provenance, never
 * a key here.
 */
export const GATE_MARK = {
  version: { type: 'string|null', required: true },
  direction: text,
  pins: { type: 'array', required: false, items: { type: 'object', keys: MARK_PIN } },
  remarks: { type: 'array', required: false, items: { type: 'string' } },
};

/** The word an answer block gives as its `option` when it answers open product choices rather than the gate. */
export const CHOICES_OPTION = 'choices';

/**
 * A gate's answer block, as the answer file holds it under `answer`: the
 * option picked, the note sent with it, and the mark a marking continue takes.
 * With the option `choices` it answers the request's open choices instead:
 * `picks`, a choice's name to a way's id or to `{other: <own words>}`, and
 * `ask_first`, the names to explain before they are answered, one of the two
 * at least. Provenance rides beside it as on every answer and is not part of
 * this shape.
 */
export const GATE_ANSWER = {
  option: text,
  note: optionalText,
  mark: { type: 'object', required: false, keys: GATE_MARK },
  picks: { type: 'object', required: false },
  ask_first: { type: 'array', required: false, items: { type: 'string' } },
  unread: optionalFlag,
};

/** What a driver says with `unread` on an answer. */
export const UNREAD_NOTE = 'true on an answer that was given with nobody reading its question, as by a standing setting. The approval counts as any other; the points its question listed do not count as read by a person, and it never accepts or answers one. Absent or false: a person read it; any other value is read as true.';

/** How the state's `points` block is read: a list of entries by a point's name, each with what it `is`, its `node` and its `attempt`. */
export const POINTS_NOTE = 'The record of each point marked with a harm or left as a person\'s choice, by its name. The engine alone writes it and only ever adds. The last entry that opens or closes says what the point is now; the others change nothing. Later versions may add words: a point whose last word you do not know is open. A run without the block is read from its summaries. The words and marks of a point are those of its last raised or said entry, its harm the gravest of all.';

/** A change to a whole question set, as an answer block carries it: the person's note, nothing else. */
export const QUESTION_ANSWER_REWORK = {
  note: text,
};

/**
 * A question set's answer block, as the answer file holds it under `answer`:
 * the picked option (beside a change only the literal `rework`), the answers
 * by question id, and a change to the whole set. Provenance rides beside it
 * as on every answer and is not part of this shape.
 */
export const QUESTION_ANSWER = {
  option: optionalText,
  answers: { type: 'object', required: false },
  rework: { type: 'object', required: false, keys: QUESTION_ANSWER_REWORK },
};

/** Where an edition's preparation runs, as its `at` names it: before a gate is asked, or before a running step closes. */
export const GATE_PREPARE_AT = { gate: 'gate', step: 'step' };

/**
 * What an edition that prepares lists in `lib/gate-prepare.json`: the kinds of
 * gate it prepares and the steps, by node id. One of the two at least.
 */
export const GATE_PREPARE_LIST = {
  gate_kinds: { type: 'array', required: false, items: { type: 'string' } },
  steps: { type: 'array', required: false, items: { type: 'string' } },
};

/** What the `gate-prepare` verb hands the edition's `gatePrepare`. */
export const GATE_PREPARE_CALL = {
  state: text,
  node: text,
  check: flag,
  at: { type: 'string', required: true, values: Object.values(GATE_PREPARE_AT) },
};

/**
 * A key a caller may send under another spelling, by that spelling. The host's
 * question tool names its multi-choice flag `multiSelect`, so a request or a
 * question set written by hand arrives carrying it. Read on the way in and
 * never written: what the engine emits carries the declared key alone.
 */
export const REQUEST_ALIASES = { multiSelect: 'multi_select' };

/**
 * `object` with each aliased key under its declared name, in the same place,
 * as `{value, renamed}` — `renamed` the aliases read, as written. An alias
 * sent beside the key it stands for is left as sent, for the caller's own
 * unknown-key check to name. Anything but a plain object is returned as given.
 */
export function canonicalKeys(object) {
  if (object === null || typeof object !== 'object' || Array.isArray(object)) return { value: object, renamed: [] };
  const renamed = Object.keys(REQUEST_ALIASES).filter(alias => Object.hasOwn(object, alias) && !Object.hasOwn(object, REQUEST_ALIASES[alias]));
  if (!renamed.length) return { value: object, renamed };
  const value = Object.fromEntries(Object.entries(object).map(([key, held]) => [renamed.includes(key) ? REQUEST_ALIASES[key] : key, held]));
  return { value, renamed };
}

/** A gate's subject: the one output the gate asks to approve. Its kinds are `SUBJECT_KINDS`. */
export const CHECKPOINT_SUBJECT = {
  path: text,
  kind: text,
};

/**
 * One risk of a gate checkpoint: what could go wrong, the change that would
 * resolve it, and the step that recorded it. `point` is an open point's name,
 * the same at every checkpoint however it is worded: to compare by, never to show.
 */
export const CHECKPOINT_RISK = {
  risk: text,
  change: optionalText,
  node: text,
  point: optionalText,
  harm: optionalText,
};

/** What an open point holds up, as a step writes it and a checkpoint carries it (`risk-weight.mjs`). */
const WEIGHT = {
  holds: { type: 'string', required: false, values: RISK_HOLDS },
  why: { type: 'string', required: false, values: RISK_WHYS },
  settled_by: { type: 'string', required: false, values: RISK_SETTLERS },
  cause: optionalText,
};

/** What each of those keys says, and what names a finding, as the interface file says it. */
export const WEIGHT_NOTES = {
  holds: 'What the point holds up: now, settle it before this answer; next, before what comes after it. Absent: nobody said.',
  why: 'Why it holds something up: not-seen (nobody has seen it working), customer, data, access, money, no-cause.',
  settled_by: 'Who can settle it: ai or person.',
  cause: 'The same name on every point one fix settles. Sent in words, named by the engine.',
  point: 'The point\'s name across the run. finding-<number> names a finding of the run\'s check.',
};

/** What a point says of itself beside its weight (`settled-points.mjs`). `harm` and `left` are words, with no closed list: one may be added. */
const HARM = { harm: optionalText };
const LEFT = { left: optionalText, no_choice: optionalText };
const SETTLED = {
  settled_by: WEIGHT.settled_by,
  proof: optionalText,
  no_choice: optionalText,
  answered: { type: 'object', required: false, keys: { step: text, question_id: text, answer: text, question: optionalText, step_title: optionalText } },
};

/** What each of those keys says, as the interface file says it. */
export const MARK_NOTES = {
  harm: 'What the point could do to somebody, as its step says: fault, access, data, money, promise or none. A point with one, other than none, stays open until a proof settles it or a person answers or accepts it (state.points). Absent: nobody said. A later version may add a word: show one you do not know as it stands.',
  left: 'Why the point is still open, as its step says: tried (two rounds failed), permission, choice or waits (it can only be seen later). Absent: nobody said. A later version may add a word: show one you do not know as it stands.',
  proof: 'What shows the point is settled, in the step\'s words. The engine does not check that it is true. A point with a harm sent as settled without one stays open.',
  answered: 'The person\'s recorded answer that settles the point. The engine found it at that step, under that question.',
  no_choice: 'Why a point once left as the person\'s choice was none, in the step\'s words.',
  unreviewed_fixes: 'Fixes the browser checks made after the last review: count, as the step lists them, and files, how many files differ from what the review read, absent when that is not known. A count of 0 with files: files changed, and the step lists no fix.',
};

/**
 * A risk still open: beside those keys, the gate option that settles it and the
 * note it would send, when the step named them. An unanswered product choice is
 * one whose `risk` is its question, with its `ways` and its name in `choice`:
 * those two keys alone say an open point waits for an answer (`OPEN_NOTE`). A
 * choice the person went past has `left_open` and its name, and no `ways`
 * (`LEFT_OPEN_NOTE`). What it holds up is in `WEIGHT`'s keys, when its step said
 * so; the list is in that order. In a second check a point of the run it checks
 * has its name in this run in `first`, what the check `found` and, in `shows`, what
 * was run or read for it; a new risk has none of the three.
 */
export const CHECKPOINT_OPEN_RISK = {
  ...CHECKPOINT_RISK,
  option: optionalText,
  note: optionalText,
  ways: ways(false),
  choice: optionalText,
  left_open: { ...optionalFlag, values: [true] },
  leaning,
  ...WEIGHT,
  ...HARM,
  ...LEFT,
  first: optionalText,
  found: { type: 'string', required: false, values: ['still_there', 'could_not_tell'] },
  shows: optionalText,
};

/** How a reader tells an open point that waits for an answer from one that is only a note, as the interface file says it. */
export const OPEN_NOTE = 'An open point that carries choice and ways needs an answer; any other open point is a note, and nothing waits on it.';

/** What `left_open` on an open point says, as the interface file says it. */
export const LEFT_OPEN_NOTE = 'An open point with left_open is a choice the person went past without choosing: nothing waits on it. It carries the choice by its name in choice, and never ways. The last approval of a run lists each such choice.';

/** A risk a later step of the run settles: beside those keys, that step by id and by title. */
export const CHECKPOINT_LATER_RISK = {
  ...CHECKPOINT_RISK,
  step: text,
  step_title: text,
  no_choice: optionalText,
};

/** A settled risk: beside those keys, what settled it. */
export const CHECKPOINT_SETTLED_RISK = { ...CHECKPOINT_RISK, ...SETTLED };

const risksOf = keys => ({ type: 'array', required: true, items: { type: 'object', keys } });

/** A gate checkpoint's risks, grouped by tag (`RISK_TAGS`, `items.mjs`). */
export const CHECKPOINT_RISKS = {
  open: risksOf(CHECKPOINT_OPEN_RISK),
  tradeoff: risksOf(CHECKPOINT_RISK),
  followup: risksOf(CHECKPOINT_RISK),
  stop: risksOf(CHECKPOINT_RISK),
  resolved: risksOf(CHECKPOINT_SETTLED_RISK),
  later: risksOf(CHECKPOINT_LATER_RISK),
};

/**
 * One typed risk of a node summary, as a step writes it. `tag` is one of
 * `RISK_TAGS` (`items.mjs`); `step` goes with the `later` tag alone, `option`
 * and `note` with `open`. An open product choice is a risk whose `risk` is its
 * question: `ways` holds the two or more ways to answer it and `choice` its
 * name across the run; `leaning` names its way by its words or its id, may be
 * the text after its mark, and null withdraws it. `answer` (the way taken, or the person's own words) and
 * `left_open` (gone past unanswered) are the writer's, dropped from a patch.
 * `accepted`, on a `tradeoff` alone, is the id of the question of that step
 * whose latest answer, a person's, accepts the risk; the writer keeps it only
 * while that answer stands. `reopened` is the writer's too: it opened the item
 * again, the step did not.
 */
export const SUMMARY_RISK = {
  risk: text,
  tag: text,
  change: { type: 'string|null', required: false },
  step: optionalText,
  option: optionalText,
  note: optionalText,
  point: optionalText,
  ways: ways(false),
  choice: optionalText,
  leaning,
  answer: optionalText,
  left_open: optionalFlag,
  accepted: optionalText,
  ...WEIGHT,
  ...HARM,
  ...LEFT,
  ...SETTLED,
  reopened: { ...optionalFlag, values: [true] },
};

/** What an answer to a choice contradicts in finished work: why, and the gate's revise that runs it again when it offers one. */
export const CHECKPOINT_REDO = { option: optionalText, because: text };

/**
 * One product choice a person answered at this checkpoint or inside a step it closes: its name, its question, the way taken or
 * their own words, and in `answered_in` the title of the step whose sub-run they answered it in.
 */
export const CHECKPOINT_PICK = {
  choice: text,
  question: text,
  answer: text,
  redo: { type: 'object', required: false, keys: CHECKPOINT_REDO },
  answered_in: optionalText,
};

/** What `answered_in` on a recorded answer says, as the interface file says it. */
export const ANSWERED_IN_NOTE = 'An answer with answered_in was given in a sub-run and handed over when this run adopted it: run is the sub-run\'s id, node the step or checkpoint there that took it.';

/** The keys every checkpoint carries, whatever its kind. */
const COMMON = {
  version: { type: 'integer', required: true },
  kind: { type: 'string', required: true, values: Object.values(CHECKPOINT_KIND) },
  node: text,
  header: text,
  ask: text,
  headline: { type: 'string|null', required: true },
  progress: { type: 'object', required: true },
  run: { type: 'object', required: true },
  truncated: flag,
};

/**
 * The run a second check checks again, in `task.second_check`: its task folder
 * from the project root, its title and its workflow. The first write records it.
 */
export const SECOND_CHECK_LINK = { run: text, title: text, workflow: text };

/** What the check may say of a point the first run left open; only `gone` removes one. */
export const POINT_ANSWERS = ['gone', 'still_there', 'could_not_tell'];

/**
 * One open point of the first run: `id`, its name in this run; `point` and
 * `also`, those it had there, absent for one that had none; `run`, the second
 * check that found it, absent for the first run's own; what was recorded of it;
 * what the check `found`, its evidence (`ran` or `read`, and `shows`), `reason` when the
 * engine or the check could not tell, and `finding`, this run's number for the
 * finding that says the same.
 */
export const SECOND_CHECK_POINT = {
  id: text,
  run: optionalText,
  point: optionalText,
  also: paths(false),
  risk: text,
  change: optionalText,
  severity: optionalText,
  file: optionalText,
  ...WEIGHT,
  ...HARM,
  found: { type: 'string', required: true, values: POINT_ANSWERS },
  evidence: { type: 'object', required: false, keys: { ran: optionalText, read: optionalText, shows: optionalText } },
  reason: optionalText,
  finding: { type: 'integer', required: false },
};

/**
 * The result of a second check: the commit it looked at and the files not
 * committed then; whether the files it reads are as the first run's last check
 * saw them, by content (`unknown` when that is not on record); how many files were
 * listed to read and left out, and where that list came from; what was only
 * counted; and the points. File lists hold the first twenty names. `unlisted`,
 * git's reason, stands in place of the read counts when it could not list the
 * changed files; `uncommitted_unknown` says it could not tell the
 * uncommitted ones either, so their count of 0 means nothing. `no_first_result`
 * says the first run recorded no result of its check, and `first_issues`
 * beside it how many issues that check recorded all the same.
 */
export const SECOND_CHECK_RESULT = {
  run: text,
  no_first_result: { ...optionalFlag, values: [true] },
  first_issues: { type: 'integer', required: false },
  commit: { type: 'string|null', required: true },
  uncommitted: paths(true),
  uncommitted_count: { type: 'integer', required: true },
  uncommitted_unknown: { ...optionalFlag, values: [true] },
  compared: { type: 'string', required: true, values: ['same', 'changed', 'unknown'] },
  changed: paths(false),
  changed_count: { type: 'integer', required: false },
  read_from: { type: 'string', required: true, values: ['first_check', 'named'] },
  read: { type: 'integer', required: false },
  not_read: { type: 'integer', required: false },
  not_read_files: paths(false),
  unlisted: optionalText,
  not_checked: { type: 'object', required: true, keys: { earlier: { type: 'integer', required: true }, choices: { type: 'integer', required: true } } },
  points: { type: 'array', required: true, items: { type: 'object', keys: SECOND_CHECK_POINT } },
};

/**
 * Why a checkpoint recommends no way on, in `recommended.withheld`, each word
 * with what it says. The engine sets it wherever it marks no option.
 */
export const WITHHELD = {
  'settle-first': 'a point to settle first, or a critical one, is still open',
  suite: 'the full test suite did not run in the check, or whether it did is not recorded',
  unfinished: 'the check ended without its verdict',
  choice: 'a product choice is still open',
  step: 'the step itself recommended no option, for its own reason',
  unlisted: 'git could not list the changed files for a second check',
  rework: 'an answer contradicts finished work, and no way back to that work is offered any more',
};

/** What `recommended.withheld` says, beside its words. */
export const WITHHELD_NOTE = `recommended.withheld is there only while option is null, and says why no way on is recommended: ${Object.entries(WITHHELD).map(([word, says]) => `${word}, ${says}`).join('; ')}. `
  + 'reason says it in words a person reads. A later version may add a word: read one you do not know as no way on being recommended.';

/** What a checkpoint recommends: the option, or null, and why. */
const RECOMMENDED = {
  option: { type: 'string|null', required: true },
  reason: { type: 'string|null', required: true },
  withheld: { type: 'string', required: false, values: Object.keys(WITHHELD) },
};

/** The checkpoint's keys, by kind. */
export const CHECKPOINT_KEYS = {
  [CHECKPOINT_KIND.gate]: {
    ...COMMON,
    gate_kind: gateKind,
    next: { type: 'object|null', required: true },
    subject: { type: 'object', required: false, keys: CHECKPOINT_SUBJECT },
    review: { type: 'array', required: true },
    // The files a request carries after the review list's: the subject the
    // engine's own rule names when the definition picked another.
    more_artifacts: paths(false),
    closed: { type: 'array', required: true },
    fixes: { type: 'array', required: true },
    unreviewed_fixes: { type: 'object', required: false, keys: { count: { type: 'integer', required: true }, files: { type: 'integer', required: false } } },
    held: { type: 'array', required: false },
    decisions: { type: 'object', required: true },
    risks: { type: 'object', required: true, keys: CHECKPOINT_RISKS },
    picks: { type: 'array', required: false, items: { type: 'object', keys: CHECKPOINT_PICK } },
    // What a second check found, with the lines a person reads.
    second_check: { type: 'object', required: false, keys: { ...SECOND_CHECK_RESULT, lines: paths(true) } },
    // What the check left behind, a line each, never cut.
    check_notes: paths(false),
    // The harmful risks the person accepted in the steps before it, in one line: said at this checkpoint alone.
    accepted_line: optionalText,
    ...asked,
    ...askedEarlier,
    recommended: { type: 'object', required: true, keys: RECOMMENDED },
    owed_suite: { type: 'string', required: false },
    no_tests: { type: 'string', required: false },
    evidence: paths(false),
    options: { type: 'array', required: true },
    approves: { type: 'array', required: true },
    directions,
  },
  [CHECKPOINT_KIND.question]: {
    ...COMMON,
    questions: { type: 'array', required: true },
    ...asked,
  },
};

/** The triage classes, lowest first, as the autonomy policy names them. */
export const TRIAGE_CLASSES = ['decide-alone', 'record', 'consult', 'approve'];

/** What may raise a triage's class above its family's own. */
export const TRIAGE_RAISED_BY = ['floor', 'band', 'wording', 'reader'];

/** The second reader's verdict on a question, as the question set carries it and the triage records it. */
export const READER_VERDICT = {
  verdict: { type: 'string', required: true, values: ['agree', 'raise'] },
  reason: text,
};

/**
 * The triage the state writer records on an in-node question: on a settled,
 * defaulted or held decision, on a person's answer to a question it left to
 * ask, and under the node summary's `asked_triage`. `family` is the family
 * applied, `proposed` the one the node proposed, `reader` the second reader's
 * verdict as sent.
 */
export const QUESTION_TRIAGE = {
  version: { type: 'integer', required: true },
  class: { type: 'string', required: true, values: TRIAGE_CLASSES },
  floor: paths(false),
  family: optionalText,
  band: optionalText,
  raised_by: { type: 'string', required: false, values: TRIAGE_RAISED_BY },
  proposed: optionalText,
  reader: { type: 'object', required: false, keys: READER_VERDICT },
  advice: { type: 'string', required: false, values: ['not_obtained'] },
  held: optionalFlag,
};

/**
 * The triage a gate carries under a policy that classes it: on its request,
 * and on the answer the state writer records. `family` is the family applied,
 * `proposed` the one a step the gate closes proposed for it.
 */
export const GATE_TRIAGE = {
  version: { type: 'integer', required: true },
  class: { type: 'string', required: true, values: TRIAGE_CLASSES },
  floor: paths(false),
  family: text,
  band: optionalText,
  raised_by: { type: 'string', required: false, values: TRIAGE_RAISED_BY },
  proposed: optionalText,
};

/**
 * The key of a task node's summary that speaks for the gate closing it: the
 * policy family the step proposes for that gate, or null to withdraw one.
 */
export const SUMMARY_GATE_KEYS = {
  gate_family: { type: 'string|null', required: false },
};

/** The most characters an outcome title holds. */
export const OUTCOME_TITLE_MAX = 80;

/**
 * The run's outcome named for a person, on the summary of the step that first
 * reads and shapes the request: a plain name in the request's language, one
 * line of at most `OUTCOME_TITLE_MAX` characters, written once. A driver takes
 * the first one in graph order.
 */
export const SUMMARY_OUTCOME_KEYS = {
  outcome_title: { type: 'string', required: false },
};

/**
 * The keys of a task node's summary only the classing write records: the ids it
 * left to ask, and the triage each classed one was classed under, by id.
 */
export const SUMMARY_WRITER_KEYS = {
  asking: paths(false),
  asked_triage: { type: 'object', required: false, see: 'question_triage' },
};

/**
 * The key of a `workflow:` step's summary only the hand-over of its sub-run
 * writes: the choices of this run the sub-run asked whose answer settled none of them.
 */
export const SUMMARY_SUBRUN_KEYS = {
  unmatched_answers: { type: 'array', required: false, items: { type: 'object', keys: { choice: text, question_id: optionalText } } },
};

/** What `unmatched_answers` holds, as the interface file says it. */
export const UNMATCHED_NOTE = 'Choices of this run the sub-run asked, under their id or in their words, whose answer settled none of them: the question was not word for word the one here, the options were not the ones here, or the answer not exactly one of them.';

/** The heading of the section a report names its applied standards under, as a table. */
export const STANDARDS_SECTION = 'Standards Applied';

/** How many of a table's rows are read: the rows past it are dropped, with a note. */
export const STANDARDS_CAP = 64;

/**
 * One standard a task group or a step applied: the standards file, a path from
 * the root of the repository the run runs in, with forward slashes, and the
 * rule in it, its `###` heading as the file writes it, null when none was
 * named — the two spellings of the candidate store's applied record (the
 * plugin's `lib/standards-shapes.mjs`).
 */
export const STANDARD_APPLIED = {
  file: text,
  rule: { type: 'string|null', required: true },
};

const applied = required => ({ type: 'array|null', required, items: { type: 'object', keys: STANDARD_APPLIED } });
const kept = { type: 'integer', required: false };

/**
 * One task group the plan marks done, on the summary of the step that runs the
 * plan: its id as the verbs report it, the wave it returned in, and the
 * standards its report names as applied — null when the report could not be
 * read for them, which is not "none". `standards_kept` is there only when the
 * table held more rows than are read: how many standards the list holds.
 */
export const TASK_GROUP = {
  group: { type: 'integer|string', required: true },
  wave: { type: 'integer', required: true },
  standards_applied: applied(true),
  standards_kept: kept,
};

/**
 * The keys of a step's summary that say which standards it applied.
 * `standards_from` is the step's to send: the file of the run, from the task
 * directory, whose table the writer reads. The other three only the writer
 * records (`SUMMARY_STANDARDS_WRITER_KEYS`): the step's own list with its
 * `standards_kept`, read from that file, and `task_groups`, one item per group
 * return, on the step that runs an implementation plan.
 */
export const SUMMARY_STANDARDS_KEYS = {
  standards_from: { type: 'string|null', required: false },
  standards_applied: applied(false),
  standards_kept: kept,
  task_groups: { type: 'array', required: false, items: { type: 'object', keys: TASK_GROUP } },
};

/** Those of them a patch never sets: one it sends is dropped with a note. */
export const SUMMARY_STANDARDS_WRITER_KEYS = ['standards_applied', 'standards_kept', 'task_groups'];

/** What verification found of one requirement: built as its text says, or left open by a finding. */
export const REQUIREMENT_RESULTS = ['met', 'open'];

/**
 * One requirement's latest result, on the summary of the step that runs the
 * verification: the specification's own id (a done-when line of the task is
 * `done-when-<n>`, in the task's order), its text as the specification states
 * it, the story or section heading it sits under when there is one, the
 * result, and on an open one what leaves it open: `finding`, the run's issue
 * number, `step`, the id of a later step whose own check found it unmet, or
 * both.
 */
export const REQUIREMENT_RESULT = {
  id: text,
  text,
  group: optionalText,
  result: { type: 'string', required: true, values: REQUIREMENT_RESULTS },
  finding: { type: 'integer', required: false },
  step: optionalText,
};

/** How a finding's `refs` and a requirement's result are read together. */
export const REQUIREMENT_REFS_NOTE = 'A finding\'s refs name the requirements it bears on, not those it leaves open: an open finding may name one that is met. '
  + 'Only a requirement\'s own finding or step says what leaves it open.';

/** One requirement a step after the verification checked itself, by the specification's id. */
export const REQUIREMENT_CHECK = {
  id: text,
  result: { type: 'string', required: true, values: REQUIREMENT_RESULTS },
};

/**
 * The key a step after the verification sends the requirements it checked
 * under. It stays on that step's summary, and the writer brings the
 * verification step's `requirement_results` up to date from it.
 */
export const SUMMARY_CHECK_KEYS = {
  requirements_checked: { type: 'array|null', required: false, items: { type: 'object', keys: REQUIREMENT_CHECK } },
};

/**
 * The keys of the verification step's summary only the writer records: from
 * the spec conformance reviewer's findings file through `findings-merge`, each
 * cycle, and from what a later step sends as `requirements_checked`; and in a
 * second check the answers to the first run's open points, through the same verb;
 * and what a check left behind that the next checkpoint says (`check_notes`).
 */
export const SUMMARY_VERIFICATION_KEYS = {
  requirement_results: { type: 'array', required: false, items: { type: 'object', keys: REQUIREMENT_RESULT } },
  second_check: { type: 'object|null', required: false, keys: SECOND_CHECK_RESULT },
  check_notes: { type: 'array', required: false, items: { type: 'object', keys: { kind: { type: 'string', required: true, values: ['no_verdict', 'accepted', 'unlisted'] }, text: { type: 'string', required: true } } } },
};

/** Those a patch never sets: one it sends is dropped with a note. */
export const SUMMARY_VERIFICATION_WRITER_KEYS = ['requirement_results', 'second_check', 'check_notes'];

/**
 * What the reader of a table says about what it could not record as reported,
 * each a warning and never a refusal. `<subject>` is `Group <id>` or
 * `Step <node>`; `standards-unrecorded` is the writer's, for a run with no
 * step that runs the plan.
 */
export const STANDARD_NOTES = {
  'standards-unread': '<subject>: <report> <reason>, so its standards are not recorded',
  'standards-truncated': '<subject>: the Standards Applied table holds <rows> rows; the first <cap> are read and the other <dropped> dropped',
  'standard-row-malformed': '<subject>: a row of the Standards Applied table names no file; the row is dropped',
  'standard-file-outside': `<subject>: <value> is not a path from the project root inside ${DOCS_ROOT}; the row is dropped`,
  'standard-file-missing': '<subject>: <file> is not a file in the project; the row is dropped',
  'standard-rule-unknown': '<subject>: <file> holds no rule headed <rule>; the file is recorded without a rule',
  'standards-unrecorded': 'the run names no step that runs the plan, so the groups\' standards are not recorded',
};

/**
 * The freeze's refusals of a run's stage map (`orchestrator.options.stages`),
 * raised by `stages.mjs` before anything is written: a map sent to a workflow
 * that declares no stages, a stage it does not declare, a value the stage does
 * not take (or `provided` without `from:`), two required stages that exclude
 * each other or a value against the one an input's preset fixes, and a stage
 * `with:` key the sub-run node already binds or the child does not declare.
 */
export const STAGE_REFUSAL = {
  undeclared: 'state-freeze-stages-undeclared',
  unknown: 'state-freeze-stage-unknown',
  value: 'state-freeze-stage-value',
  conflict: 'state-freeze-stage-conflict',
  optionBound: 'state-freeze-stage-option-bound',
  optionUnknown: 'state-freeze-stage-option-unknown',
};

/**
 * What a workflow definition declares about itself that a reader may want:
 * whether it changes code, the gates it continues by itself on a clean end,
 * each recorded `by: workflow` (a project's config may ask them again), those
 * it continues so only under a driver, those it always asks, and the stages
 * a run may require, skip, hand in or configure (`stages.mjs`), as declared.
 */
export const WORKFLOW_DECLARATIONS = {
  changes_code: { type: 'boolean', required: false, default: false },
  auto_continue: { type: 'array', required: false, default: [], items: { type: 'string' } },
  driven_auto_continue: { type: 'array', required: false, default: [], items: { type: 'string' } },
  always_ask: { type: 'array', required: false, default: [], items: { type: 'string' } },
  stages: { type: 'object', required: false, default: {} },
};

/**
 * The variable a session's starter — a script, a CI job, a launcher — hands
 * the engine a ladder in: a JSON object, or the path of a file holding one.
 */
export const HANDED_IN_VARIABLE = 'MAISTER_SUBAGENTS';

/**
 * The hosts the engine knows, the variable a starter hands the asking
 * session's id in, and the variable each host names its own session in. Their one source is `lib/host.mjs`, beside
 * the line the build stamps, which code outside the engine reads too.
 */
export { HOSTS, MAISTER_SESSION_ID, OWN_SESSION_VARIABLES } from '../../../../lib/host.mjs';

/**
 * Codex's question tool as the engine prints its call on a Codex build:
 * `{questions: [CODEX_QUESTION]}`, at most `CODEX_ASK.questions` questions to
 * a call — a split multi-select's item questions counted after the split —
 * each with two to `CODEX_ASK.options` options of its own, the recommended
 * first, and a header of `CODEX_ASK.header` characters or fewer. Codex adds
 * None of the above, with a note, itself. A gate's question is `decision`, a
 * revise note's `note`; the label map written beside the record maps each
 * label back to the option id it stands for. The builders take the limits
 * from here.
 */
export const CODEX_ASK = { tool: 'request_user_input', questions: 3, options: 3, header: HEADER_MAX };

/** One option of a Codex question: what a person reads, and the one sentence beside it. */
export const CODEX_OPTION = { label: text, description: text };

/** One question of a Codex call. */
export const CODEX_QUESTION = {
  id: text,
  header: text,
  question: text,
  options: { type: 'array', required: true, items: { type: 'object', keys: CODEX_OPTION } },
};

/**
 * The Antigravity CLI's question tool as the engine prints its call on an agy
 * build: `{questions: [AGY_QUESTION]}`, with no limit on the questions or
 * their options. Options are plain labels, the recommended first and marked;
 * each option's description goes in the question's text, and the CLI adds its
 * own Write-in. The label map written beside the record is keyed by position
 * (`A1`, `A2`, … in call order), each `{question, multi, labels}`.
 */
export const AGY_ASK = { tool: 'ask_question' };

/** One question of an agy call. */
export const AGY_QUESTION = {
  question: text,
  options: { type: 'array', required: true, items: { type: 'string' } },
  is_multi_select: flag,
};

/**
 * opencode's question tool as the engine prints its call on an opencode build:
 * `{questions: [OPENCODE_QUESTION]}`, built from the plain profile's fields.
 * The tool limits no count of questions or options, so every option is listed,
 * More details among them, the recommended first; a multi-select is one
 * question with `multiple` set; a header is held to `OPENCODE_ASK.header`
 * characters. The tool offers a typed answer on every question itself, so no
 * Other is added. The label map written beside the record is an array in call
 * order (`OPENCODE_LABELS`), since the call carries no question id and the
 * answer is one label list a question, read by position.
 */
export const OPENCODE_ASK = { tool: 'question', header: HEADER_MAX };

/** One option of an opencode question: what a person reads, and the one sentence beside it. */
export const OPENCODE_OPTION = { label: text, description: text };

/** One question of an opencode call. */
export const OPENCODE_QUESTION = {
  header: text,
  question: text,
  options: { type: 'array', required: true, items: { type: 'object', keys: OPENCODE_OPTION } },
  multiple: flag,
};

/** The opencode label map: one entry a question, in call order, each label without its mark mapped to the option id it stands for. */
export const OPENCODE_LABELS = {
  type: 'array',
  required: true,
  items: { type: 'object', keys: { id: text, labels: { type: 'object', required: true, value_type: 'string' } } },
};

/** The question record's label map, and the lines a Codex brief prints above a call and above a typed question. */
export { ASK_LABELS, QUESTION_LINE, TYPED_LINE } from './ask-record.mjs';

/** Where the state records a handed-in ladder, written by the freeze alone. */
export const HANDED_IN_STATE_KEY = 'orchestrator.options.subagents.handed_in';

/** How a ladder was handed in: as the variable's own value, or in the file it names. */
export const HANDED_IN_SOURCES = ['env', 'file'];

/**
 * What a handed-in ladder holds, in the shape of the same keys of a project's
 * `subagents` block: the rungs it remaps, and an entry per agent.
 */
export const HANDED_IN_LADDER = {
  tiers: { type: 'object', required: false },
  agents: { type: 'object', required: false },
};

/**
 * The record the freeze keeps of a handed-in ladder. `fingerprint` is
 * `sha256:` over the bytes read, absent when the named file could not be
 * read; `applied` is false for a ladder the engine refused, which then
 * carries neither `tiers` nor `agents`.
 */
export const HANDED_IN_RECORD = {
  source: { type: 'string', required: true, values: HANDED_IN_SOURCES },
  fingerprint: optionalText,
  applied: flag,
  ...HANDED_IN_LADDER,
};

/**
 * `verification_context.suite_run`'s values, whether the cycle's full test
 * suite ran: `passed`; `failed`; `skipped`, the implementation phase's full
 * run stands; `scoped_by_rule`, a rule written in the project's standards or
 * instructions file kept the full suite out of local runs and the tests it
 * names ran instead; `no_test_command`, the project has nothing to run tests
 * with, as `suite_search` says; `not_run`, anything else. Absent or null reads as not
 * recorded.
 */
export const SUITE_RUNS = ['passed', 'failed', 'skipped', 'scoped_by_rule', 'no_test_command', 'not_run'];

/**
 * `verification_context.suite_rule`, beside a `scoped_by_rule` run: the file
 * the rule was read from and the rule as written there. The test suite's
 * `tests` block carries the same pair as `scope`.
 */
export const SUITE_RULE = {
  file: text,
  rule: text,
};

/**
 * `verification_context.suite_search`, beside a `no_test_command` run: why the
 * project has no tests to run, and where a test command was looked for. The
 * test suite's `tests` block carries the same pair as `search`. Without both
 * the run reads as `not_run`.
 */
export const SUITE_SEARCH = {
  reason: text,
  looked_in: text,
};

/**
 * Where the run's implementation plan is: the `orchestrator.options` key the
 * brief records when a step's `plan` input names a file elsewhere, relative to
 * the run directory, and the path a run without the key has it at.
 */
export const PLAN_LOCATION = { option: PLAN_OPTION, default: DEFAULT_PLAN };

/**
 * The JSON line `run-complete --json` prints above the marker, whatever the
 * ending: `asked_earlier` stands only on a completed top-level run, empty when
 * nothing is left to say, each item as a request carries it with the
 * `sentence` to show.
 */
export const RUN_COMPLETE_FACTS = {
  marker: text,
  asked_earlier: { type: 'array', required: false, items: { type: 'object', keys: { ...askedEarlier.asked_earlier.items.keys, sentence: text } } },
};

/**
 * What `runner-step --runner=implementation` prints beside `dispatch` and
 * `inline`, each only when it is not the usual case: the plan's path, and
 * `closing_suite` when the closing run of the full test suite may be left out
 * because the verify step `by` comes next and runs it. No key means it runs.
 */
export const RUNNER_STEP_FACTS = {
  plan: optionalText,
  closing_suite: {
    type: 'object',
    required: false,
    keys: { run: { type: 'boolean', required: true, values: [false] }, by: text, reason: text },
  },
};

/** The names of a shape's keys, in declared order. */
export function keysOf(shape) {
  return Object.keys(shape);
}

/**
 * The result `update-branch` leaves: one file per call, written by the
 * `update-branch-result` verb, which validates what the session sends and
 * derives every fact git or the run records. A caller that started the skill
 * reads it instead of the closing prose. The file is
 * `<run>/update-branch.json` when the call names a run, or the path the call
 * gives; a later call replaces it.
 */
export const UPDATE_BRANCH_RESULT_VERSION = 1;

/** The result's file name inside a run's task directory. */
export const UPDATE_BRANCH_RESULT_FILE = 'update-branch.json';

/**
 * How the call ended. `refused`: stopped before merging, nothing changed.
 * `stopped`: a merge was started or adopted and is not committed.
 */
export const UPDATE_BRANCH_OUTCOMES = ['merged', 'merged-with-conflicts-resolved', 'up-to-date', 'refused', 'stopped'];

/**
 * What happened to the run's start commit. `none`: no run, or the call ended
 * before the move. `left-alone`: HEAD's merge brought in something other than
 * the merged ref, so the base was not moved.
 */
export const UPDATE_BRANCH_BASE_STATUSES = ['moved', 'unchanged', 'refused', 'left-alone', 'none'];

/** Who accepted the conflict resolutions: a person in session, or the skill on its own evidence under a driver. */
export const UPDATE_BRANCH_DECIDERS = ['person', 'skill'];

/** Whether the project's checks ran after the merge was staged. */
export const UPDATE_BRANCH_CHECK_STATUSES = ['ran', 'not-run'];

const sha = { type: 'string|null', required: true };
const count = { type: 'integer|null', required: true };

/** The start commit before and after the move; present only when it moved. */
export const UPDATE_BRANCH_START_COMMIT = { from: text, to: text };

/** The run the call moved, or would have moved. */
export const UPDATE_BRANCH_RUN = {
  task_path: text,
  base_status: { type: 'string', required: true, values: UPDATE_BRANCH_BASE_STATUSES },
  start_commit: { type: 'object|null', required: true, keys: UPDATE_BRANCH_START_COMMIT },
  refusal: { type: 'string|null', required: true },
};

/** A run the search set aside, and why. */
export const UPDATE_BRANCH_SKIPPED_RUN = { task_path: text, reason: text };

/** One conflicting file: what was kept and why, and whether it is resolved and staged. */
export const UPDATE_BRANCH_CONFLICT = { path: text, kept: text, why: text, resolved: flag };

/** Who accepted the resolutions, and on what. */
export const UPDATE_BRANCH_RESOLUTIONS = {
  decided_by: { type: 'string', required: true, values: UPDATE_BRANCH_DECIDERS },
  reason: text,
};

/** The test suite's result, as the test-suite runner wrote it. */
export const UPDATE_BRANCH_TESTS = {
  status: { type: 'string|null', required: true },
  passed: count,
  failed: count,
  errors: count,
  skipped: count,
  command: { type: 'string|null', required: true },
  command_by_runner: { type: 'boolean', required: false },
  failed_on_base: { type: 'integer', required: false },
  search: { type: 'object', required: false, keys: SUITE_SEARCH },
};

/** One other check the runner ran: lint, typecheck, build. */
export const UPDATE_BRANCH_CHECK = {
  name: text,
  command: { type: 'string|null', required: true },
  status: { type: 'string', required: true, values: ['passed', 'failed'] },
  fails_on_base: { type: 'boolean', required: false },
};

/** The checks, run on the staged merge before its commit. */
export const UPDATE_BRANCH_CHECKS = {
  status: { type: 'string', required: true, values: UPDATE_BRANCH_CHECK_STATUSES },
  reason: { type: 'string|null', required: true },
  tests: { type: 'object|null', required: true, keys: UPDATE_BRANCH_TESTS },
  checks: { type: 'array', required: true, items: { type: 'object', keys: UPDATE_BRANCH_CHECK } },
};

/** The result file's keys. Shas are full; `merge_commit` is set only on a merged outcome. */
export const UPDATE_BRANCH_RESULT = {
  version: { type: 'integer', required: true },
  outcome: { type: 'string', required: true, values: UPDATE_BRANCH_OUTCOMES },
  reason: { type: 'string|null', required: true },
  driver: text,
  branch: { type: 'string|null', required: true },
  merged_ref: { type: 'string|null', required: true },
  merged_tip: sha,
  merge_commit: sha,
  adopted: flag,
  run: { type: 'object|null', required: true, keys: UPDATE_BRANCH_RUN },
  skipped_runs: { type: 'array', required: true, items: { type: 'object', keys: UPDATE_BRANCH_SKIPPED_RUN } },
  conflicts: { type: 'array', required: true, items: { type: 'object', keys: UPDATE_BRANCH_CONFLICT } },
  resolutions: { type: 'object|null', required: true, keys: UPDATE_BRANCH_RESOLUTIONS },
  checks: { type: 'object', required: true, keys: UPDATE_BRANCH_CHECKS },
  notes: { type: 'array', required: true, items: { type: 'string' } },
  pushed: flag,
  written_at: text,
};
