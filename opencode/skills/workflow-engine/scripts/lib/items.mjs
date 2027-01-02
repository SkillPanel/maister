/**
 * The items a node summary records — decisions, risks, artifacts — read in one
 * typed shape, whatever shape a run wrote them in.
 *
 * Why this module exists. A summary's lists began as free strings, with meaning
 * carried by a prefix (`open:`, `recommend stop:`, `defaulted:`), and every
 * reader parsed the prefixes its own way: the gate brief, the dashboard and the
 * prior-phase context each kept a private reading, and a map item was joined
 * field by field, so who decided and whether it was the recommended answer read
 * as part of the decision's text. The record now carries the type itself —
 * `{decision, by}` and `{risk, tag, change}` — and the strings stay valid, so
 * every reader asks this module rather than keeping its own reading.
 *
 * The legacy reading. Any state written since the compatibility floor reads:
 *
 * | Stored                                         | Read as                                        |
 * |------------------------------------------------|------------------------------------------------|
 * | a decision string                              | `{decision, by: run}`                          |
 * | `defaulted: <id> -> <taken>`                   | `{decision: <taken>, by: default, question_id}`|
 * | `asked: <q> -> <a> (answered by <who> at <t>)` | `{decision: <a>, by: operator, question, …}`   |
 * | `{decision, rationale}` with no `by`           | `by: run`                                      |
 * | `{question, answer}`                           | `{decision: <answer>, by: operator}`           |
 * | `{option, answered_by, at, …}` (a gate answer) | `{decision: <label>, by: operator, …}`         |
 * | a risk string with no tag                      | `{risk, tag: open}`, the arrow split off       |
 * | `open:` `tradeoff:` `followup:` prefixes       | that tag                                       |
 * | `left for later:`                              | `followup`                                     |
 * | `recommend stop:`                              | `stop`                                         |
 * | `resolved:` or `(resolved …)`                  | `resolved`                                     |
 * | `{risk, tag: later}` naming no `step`          | `{risk, tag: open}`                            |
 * | the marked form of a choice (`CHOICE_FORM`)    | `{risk: <question>, tag, ways, choice, leaning?}` |
 * | a bare-string artifact                         | `{path, label: null, html: null, role: null}`  |
 * | a fix string                                   | `{finding: null, change: <text>}`              |
 *
 * A fix — something a node changed without asking, recorded in its summary's
 * `fixes_applied` as `{finding, change}` — is neither a decision nor a risk:
 * the run settled nothing, it repaired what was found.
 *
 * Nothing here rewrites what is stored: a reader normalises on the way in, and
 * the writer keeps every item as it was sent, a well-formed choice excepted,
 * which it stores in the typed shape.
 *
 * Pure: no imports beyond a hash and the display helper, no I/O.
 */

import { createHash } from 'node:crypto';

import { sentence } from './display.mjs';

/** Who settled a decision: a person, the run's own analysis, an audit, or a default taken for nobody. */
export const DECISION_BY = ['operator', 'run', 'audit', 'default'];

/**
 * A gate continued by the project's `config.yml` (`auto_continue`): the run
 * records it, never a step, so it is no value a step's closing write offers.
 */
export const BY_CONFIG = 'config';

/**
 * A gate continued by its workflow's own default (`auto_continue` in the
 * definition) on a clean end: recorded by the run, like the config's.
 */
export const BY_WORKFLOW = 'workflow';

/** The sources of a gate's continue the run records itself, never a step or a person. */
export const CONTINUE_SOURCES = [BY_CONFIG, BY_WORKFLOW];

/** Every source a reader knows a decision by: a step's four, the config's and the workflow default's. */
export const DECISION_SOURCES = [...DECISION_BY, ...CONTINUE_SOURCES];

/**
 * The words a reader sees for who made a decision, by the record's `by`. The dashboard keeps a static copy
 * of this map, which a test holds equal; `operator` reads as the person's name where the record holds one.
 */
export const SOURCE_LABELS = { run: 'Analysis', audit: 'Audit', default: 'Default', operator: 'You', config: 'Project config', workflow: 'Workflow default' };

/** What a host calls itself in an answer's `actor.id`, as a reader names it. */
export const HOST_LABELS = { copilot: 'Copilot' };

/** A host's display name for its actor id; an id this build does not know reads as itself. */
export function hostLabel(id) {
  return Object.hasOwn(HOST_LABELS, id) ? HOST_LABELS[id] : id;
}

/**
 * A triage class as a reader names it, keyed by the policy's class ids
 * (`policy.mjs` `CLASSES`). The id stays the policy's word in every record;
 * only what is printed for a person reads this.
 */
export const CLASS_WORDS = {
  'decide-alone': 'the run decides it alone',
  record: 'recorded for you',
  consult: 'needs advice',
  approve: 'needs your approval',
};

/** A class's words for its id; an id this build does not know reads as itself. */
export function classWords(id) {
  return Object.hasOwn(CLASS_WORDS, id) ? CLASS_WORDS[id] : id;
}

/**
 * What a risk is: still open, a trade-off accepted, a follow-up for later, a
 * reason to stop, settled, or one a later step of the run settles. A `later`
 * item names that step in `step`, and is written typed: no string prefix reads
 * as one.
 */
export const RISK_TAGS = ['open', 'tradeoff', 'followup', 'stop', 'resolved', 'later'];

/** What an open point holds up: this answer, or what comes after it. */
export const RISK_HOLDS = ['now', 'next'];

/** Why an open point holds something up: nobody has seen it working, it reaches a customer, data, access or money, or its cause is unknown. */
export const RISK_WHYS = ['not-seen', 'customer', 'data', 'access', 'money', 'no-cause'];

/** Who can settle an open point. */
export const RISK_SETTLERS = ['ai', 'person'];

/** The keys an open point says what it holds up by (`risk-weight.mjs`); `cause` is a name the writer gives. */
export const RISK_WEIGHT_KEYS = ['holds', 'why', 'settled_by', 'cause'];
/** What a second check takes over with a point of the first run: what it holds up, and the harm it could do. */
export const RISK_CARRIED_KEYS = [...RISK_WEIGHT_KEYS, 'harm'];

/** The values each key with a closed list takes. */
export const RISK_WEIGHT_VALUES = { holds: RISK_HOLDS, why: RISK_WHYS, settled_by: RISK_SETTLERS };

/** What a point could do to somebody, as its step says; `none` is an answer, a missing one is not. */
export const RISK_HARMS = ['fault', 'access', 'data', 'money', 'promise', 'none'];

/** Why a point is still open, and the words a reader sees for each. */
export const LEFT_WORDS = { tried: 'tried twice', permission: 'needs your permission', choice: 'is a choice', waits: 'can only be seen later' };
export const RISK_LEFTS = Object.keys(LEFT_WORDS);

/**
 * What a point says of itself beside its weight (`settled-points.mjs`): `harm`
 * and `left`, what shows it is settled in `proof` or in the person's recorded
 * answer `answered`, and in `no_choice` why it was no choice after all.
 */
export const RISK_MARK_KEYS = ['harm', 'left', 'proof', 'answered', 'no_choice'];

/** The longest `proof` or `no_choice`: each is one line. */
export const PROOF_MAX = 200;

/** What an artifact is for: the document a phase produced, one to review beside it, evidence, or a log. */
export const ARTIFACT_ROLES = ['primary', 'review', 'evidence', 'log'];

/** How long a `headline` may run: one sentence a reader takes in at a glance. */
export const HEADLINE_MAX = 220;

/** Between a risk and the change that would resolve it: `<risk> → <what would change>`. */
const CHANGE_ARROW = /\s+(?:→|->)\s+/;

/** A risk's leading tag, in every spelling a run has written one. */
const RISK_PREFIX = /^(open|trade-?off|follow-?up|left for later|recommend stop|resolved)\s*:\s*/i;

/** Each prefix spelling, lower-cased and dashes dropped, to the tag it reads as. */
const PREFIX_TAG = {
  open: 'open',
  tradeoff: 'tradeoff',
  followup: 'followup',
  'left for later': 'followup',
  'recommend stop': 'stop',
  resolved: 'resolved',
};

/** The dashboard's older marking of a settled risk: `(resolved in round 2)` anywhere in the text. */
const RESOLVED_NOTE = /\(resolved\b/i;

/**
 * A slug key leading an item — `goods-currency-contract: …` — which names the
 * entry for a machine and says nothing to a reader. At least one dash or
 * underscore, so a prefix that carries meaning (`open:`, `Architecture:`) is
 * never taken for one.
 */
const SLUG_KEY = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+:\s+/;

/** A defaulted in-node question, as the defaults rule wrote it before decisions were typed. */
const DEFAULTED = /^defaulted:\s*(\S+)\s*->\s*(.+)$/is;

/** An in-node question a driver asked, as the question spike wrote it. */
const ASKED = /^asked:\s*(.+?)\s*->\s*(.+?)(?:\s*\(answered by\s+(.+?)\s+at\s+(\S+?)\))?\s*$/is;

/**
 * The end of a sentence: its stop, any closing quote or bracket after it, and
 * then a space or the end — so `… "Nothing yet." Then …` ends inside the quote.
 */
const SENTENCE_END = /[.!?]["'’”)\]]*(?=\s|$)/g;

/** An abbreviation whose full stop ends no sentence, read off the text before it. */
const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf)$/i;

function isMap(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A string on one line, trimmed; anything else is ''. */
export function oneLine(value) {
  if (typeof value === 'string') return value.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/** Names as a sentence lists them: `A`, `A and B`, `A, B and C`. */
export function andList(names) {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** What a person's words at a step read as, less the suffix a picker puts on the option it recommends. */
export function answerText(item) {
  const text = (isMap(item) ? oneLine(item.answer) : '') || (decisionOf(item)?.decision ?? '');
  return text.replace(/\s*\(recommended\)$/i, '');
}

/** What closes the detail an answer in a person's own words left out, inside its brackets. */
const DETAIL_CLOSE = ', as the document recommends';

/**
 * The words a person gave and the detail the document added to them, read off
 * a recorded `answer`: `{words, detail}`, `detail` null when none was added.
 * An answer holds both in one form, `<words> (<detail>, as the document
 * recommends)`, which the writer makes (`withDetail`); an older session wrote
 * it by hand, so its answers read the same.
 */
export function creditOf(answer) {
  const text = oneLine(answer);
  const whole = { words: text, detail: null };
  const end = text.replace(/\.$/, '');
  if (!end.endsWith(`${DETAIL_CLOSE})`)) return whole;
  let depth = 0;
  for (let at = end.length - 1; at > 0; at -= 1) {
    if (end[at] === ')') depth += 1;
    else if (end[at] === '(') depth -= 1;
    if (depth > 0) continue;
    const words = end.slice(0, at).trim();
    const detail = end.slice(at + 1, -(DETAIL_CLOSE.length + 1)).trim();
    return words === '' || detail === '' ? whole : { words, detail };
  }
  return whole;
}

/** `words`, a person's own, as an answer records them with the `detail` the document adds, which `creditOf` tells apart again. */
export function withDetail(words, detail) {
  const said = oneLine(words);
  if (creditOf(said).detail !== null) return said;
  const bare = oneLine(detail).replace(/[.\s]+$/, '').replace(/^\((.*)\)$/, '$1');
  const added = bare.endsWith(DETAIL_CLOSE) ? bare.slice(0, -DETAIL_CLOSE.length) : bare;
  if (said === '' || added === '') return said;
  const joined = `${said} (${added}${DETAIL_CLOSE})`;
  // Brackets of the detail's own that do not pair would hide where it starts.
  return creditOf(joined).detail === added ? joined : `${said} (${added.replace(/[()]/g, '')}${DETAIL_CLOSE})`;
}

/** The words a document says an `answer` in, `{words, close}`: the person's own, then who chose, and the document's detail named as its own. */
export function creditedWords(answer) {
  const { words, detail } = creditOf(answer);
  return detail === null ? { words, close: '— chosen by a person' }
    : { words: words.replace(/\.$/, ''), close: `— chosen by a person; ${detail}${DETAIL_CLOSE}` };
}

/**
 * The points of a person's note, one per line as they wrote them, empty lines
 * left out. Their numbers are their places here, worked out wherever a note is
 * read and never stored, so what the person wrote stays as sent.
 */
export function noteLines(note) {
  return typeof note === 'string' ? note.split(/\r\n|\r|\n/).map(line => line.trim()).filter(line => line !== '') : [];
}

/** A note on one line, for a reader with no room for more: a single point as it stands, several numbered. */
export function noteInline(note) {
  const lines = noteLines(note);
  return lines.length > 1 ? lines.map((line, index) => `${index + 1}. ${line}`).join(' ') : lines[0] ?? '';
}

/**
 * A decision carrying `chosen`, the ids of the options chosen, as a list of
 * non-empty ids; a malformed one is dropped. The key is never `option`, which
 * on a decision means a checkpoint's answer.
 */
function withChosen(result, item) {
  if (!Object.hasOwn(item, 'chosen')) return result;
  const ids = (Array.isArray(item.chosen) ? item.chosen : [item.chosen]).filter(id => typeof id === 'string' && id.trim() !== '').map(id => id.trim());
  if (ids.length) return { ...result, chosen: ids };
  const { chosen, ...rest } = result;
  void chosen;
  return rest;
}

/**
 * One decision item as `{decision, by, …}`, or null when it holds no decision
 * text. Every field the item carried is kept beside the two; `labelFor(option)`
 * names a gate answer's option, and without it the option reads as a sentence.
 * A `by` this build does not know reads as `run`, the conservative default: the
 * item is still shown, credited to the analysis.
 */
export function decisionOf(item, labelFor = null) {
  if (typeof item === 'string') {
    const text = oneLine(item);
    if (text === '') return null;
    const defaulted = DEFAULTED.exec(text);
    if (defaulted) return { decision: defaulted[2].trim(), by: 'default', question_id: defaulted[1] };
    const asked = ASKED.exec(text);
    if (asked) {
      return {
        decision: asked[2].trim(),
        by: 'operator',
        question: asked[1].trim(),
        answer: asked[2].trim(),
        ...(asked[3] ? { answered_by: asked[3] } : {}),
        ...(asked[4] ? { at: asked[4] } : {}),
      };
    }
    return { decision: text.replace(SLUG_KEY, ''), by: 'run' };
  }
  if (!isMap(item)) return null;
  const known = by => (DECISION_SOURCES.includes(by) ? by : null);
  const text = oneLine(item.decision);
  if (text !== '') {
    const by = known(item.by) ?? (typeof item.option === 'string' ? 'operator' : 'run');
    return withChosen({ ...item, decision: text, by }, item);
  }
  if (typeof item.option === 'string' && item.option !== '') {
    const label = typeof labelFor === 'function' ? labelFor(item.option) : null;
    return withChosen({ ...item, decision: label || sentence(item.option), by: known(item.by) ?? 'operator' }, item);
  }
  const answer = oneLine(item.answer);
  if (answer !== '' && Object.hasOwn(item, 'question')) {
    return withChosen({
      ...item,
      decision: answer,
      by: known(item.by) ?? 'operator',
      as_recommended: typeof item.as_recommended === 'boolean' ? item.as_recommended : null,
    }, item);
  }
  return null;
}

/** Whether `item` names a host, not a person, as who answered, whatever its `by` says. */
export function answeredByHost(item) {
  return isMap(item) && item.actor?.kind === 'host';
}

/**
 * Whether a decision is a question the host answered itself while nobody was
 * there: credited to the run, with a host as its actor. It is no operator
 * choice and no decision the run made on its analysis.
 */
export function isHostAnswer(item) {
  return decisionOf(item)?.by === 'run' && answeredByHost(item);
}

/**
 * The keys an answer's provenance is carried in, copied from an answer onto
 * the decision it becomes: who acted (`actor`), for whom (`on_behalf_of`),
 * under which rule (`policy`), on what (`evidence`) and which recommendation
 * it set aside (`override_of`). `unread: true` says that nobody read what the
 * answer approves, as when a standing setting gave it (`byPerson`). `grants` is never among them: an older
 * driver's answer may still carry it, and the key is dropped.
 */
export const PROVENANCE_KEYS = ['actor', 'on_behalf_of', 'policy', 'evidence', 'override_of', 'unread'];

/**
 * The provenance keys `source` carries, as a map of just those keys. A key
 * holding null or nothing counts as absent; anything not a map carries none.
 */
export function provenanceOf(source) {
  if (!isMap(source)) return {};
  return Object.fromEntries(PROVENANCE_KEYS.filter(key => hasValue(source, key)).map(key => [key, source[key]]));
}

/**
 * `item` with each provenance key `source` carries and `item` lacks. A key
 * holding null or nothing counts as absent on either side.
 */
export function withProvenance(item, source) {
  if (!isMap(item)) return item;
  const missing = Object.entries(provenanceOf(source)).filter(([key]) => !hasValue(item, key));
  return missing.length ? { ...item, ...Object.fromEntries(missing) } : item;
}

/** What a model has written in place of the person's name. */
const PLACEHOLDER_NAMES = new Set(['', 'user', 'operator', 'you']);

/**
 * Does `name` name nobody: not a string, or — trimmed, in any case — empty or
 * one of the placeholders a model writes for the person (`user`, `operator`,
 * `you`)?
 */
export function isPlaceholderName(name) {
  return typeof name !== 'string' || PLACEHOLDER_NAMES.has(name.trim().toLowerCase());
}

/**
 * A recorded person's name as the engine prints it: trimmed, with any `@`
 * before it dropped, so text pasted into an issue or a pull request mentions
 * nobody; `''` for a value that is not a string. The record keeps the name as
 * it was written.
 */
export function personShown(name) {
  return typeof name === 'string' ? name.trim().replace(/^@+\s*/, '') : '';
}

/**
 * An operator answer given at this terminal credited to the person who gave
 * it: `actor: {kind: person, id: <answered_by>}` added when its `via` is
 * `terminal` and it carries no `actor`. An answer with no `via`, or one a
 * driver carried, is left as it is: the engine knows who sat at the terminal,
 * and nothing about who acted elsewhere.
 */
export function withPersonActor(item) {
  if (!isMap(item) || item.via !== 'terminal' || hasValue(item, 'actor')) return item;
  const id = typeof item.answered_by === 'string' ? item.answered_by.trim() : '';
  return id === '' ? item : { ...item, actor: { kind: 'person', id } };
}

function hasValue(map, key) {
  return Object.hasOwn(map, key) && map[key] !== null && map[key] !== undefined;
}

/**
 * A gate's answer among its decisions: the last item carrying a string
 * `option`, or null when none does. A gate's decisions may hold more than its
 * answer — a note the run recorded after it, an earlier attempt's revise — so
 * the last item is not the answer, and every reader of a gate's answer asks
 * here rather than taking the tail of the list.
 */
export function gateAnswer(decisions) {
  if (!Array.isArray(decisions)) return null;
  for (let index = decisions.length - 1; index >= 0; index -= 1) {
    const item = decisions[index];
    if (isMap(item) && typeof item.option === 'string') return item;
  }
  return null;
}

/**
 * A gate's answer of the attempt it is on: the last item carrying a string
 * `option` and no `attempt`, or null. A revise the reset applied carries the
 * attempt it was given in and is history — the gate is asked again, and that
 * decision answered the earlier ask. So a reader that asks whether a gate is
 * answered now, or what its answer sets, asks here; `gateAnswer` is for the
 * readers that look for the revise itself.
 */
export function currentAnswer(decisions) {
  if (!Array.isArray(decisions)) return null;
  for (let index = decisions.length - 1; index >= 0; index -= 1) {
    const item = decisions[index];
    if (isMap(item) && typeof item.option === 'string' && !Object.hasOwn(item, 'attempt')) return item;
  }
  return null;
}

/**
 * The one patch that records a checkpoint's answer, as a refusal, a warning or
 * a brief spells it: the gate `completed` and the chosen option's id as one
 * item of `node_summaries.<gate>.decisions`. `option` is the id when the
 * caller knows it, else the placeholder a session fills in. One spelling, so
 * every place that sends a session back to record an answer names the same
 * write.
 */
export function answerPatch(gate, option = null) {
  const node = JSON.stringify(gate);
  const chosen = typeof option === 'string' && option.trim() !== '' ? JSON.stringify(option) : '"<chosen id>"';
  return `{"nodes": {${node}: {"status": "completed"}}, "node_summaries": {${node}: {"decisions": [{"option": ${chosen}}]}}}`;
}

/** A recorded time: a day, with or without the hour, and a zone; one without a zone is UTC. */
const STAMP = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/i;

/** The moment a recorded time names, or -Infinity for one that is missing or cannot be read. */
function momentOf(at) {
  const [, day, time = '00:00', zone = 'Z'] = STAMP.exec(typeof at === 'string' ? at.trim() : '') ?? [];
  const moment = day === undefined ? NaN : Date.parse(`${day}T${time}${zone.toUpperCase().replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`);
  return Number.isNaN(moment) ? -Infinity : moment;
}

/**
 * The order of two recorded times by the moment each names: below 0 when `one`
 * is earlier, above 0 when it is later, 0 for the same moment. One that is
 * missing or cannot be read is earlier than any other and equal to another
 * such, so a caller that keeps the recorded order on 0 keeps it there. Every
 * reader that asks which answer is the later one asks here: as text, an offset
 * puts them the wrong way round.
 */
export function compareStamps(one, other) {
  const [a, b] = [momentOf(one), momentOf(other)];
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Whether a decision is a change a person asked for a whole question set — a
 * `by: operator` item marked `rework: true`, as the writer folds one from an
 * answer block's `rework` note. Told apart by the marker alone, never by its
 * id: its `question_id`, `<node>-rework`, reserves nothing, and a set question
 * spelled the same is an ordinary answer.
 */
export function isChangeRecord(item) {
  return isMap(item) && item.by === 'operator' && item.rework === true;
}

/**
 * Whether a decision is an earlier answer to a question the node asked again:
 * `list` — the node's decisions — holds another answer to the same
 * `question_id` that either comes from a later attempt (the decision carrying
 * its own `attempt`), or comes from the same attempt and a later round. An
 * item with no `attempt` reads as attempt 1, and one with no `round` as round
 * 1; a round never outranks an attempt. Such an answer is history, kept beside
 * the current one and never counted as a choice. Read off the list alone, so an
 * answer a later attempt or round did not ask again stays current. A change
 * record (`isChangeRecord`) is never an earlier answer and never stands as a
 * later one: every change stays listed, each as its own record.
 */
export function isEarlierAnswer(item, list) {
  if (!isMap(item) || typeof item.question_id !== 'string' || item.question_id === '' || isChangeRecord(item)) return false;
  const own = attemptNumber(item);
  const ownRound = roundNumber(item) ?? 1;
  return list.some(other => {
    if (other === item || !isMap(other) || other.question_id !== item.question_id || isChangeRecord(other)) return false;
    const attempt = attemptNumber(other) ?? 1;
    if (own !== null && attempt > own) return true;
    return attempt === (own ?? 1) && (roundNumber(other) ?? 1) > ownRound;
  });
}

/** A decision's own `round` as a positive whole number — the reader hands it back as text — or null. */
export function roundNumber(item) {
  if (!isMap(item) || !Object.hasOwn(item, 'round')) return null;
  const value = Number(item.round);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** A decision's own `attempt` as a positive whole number — the reader hands it back as text — or null. */
export function attemptNumber(item) {
  if (!isMap(item) || !Object.hasOwn(item, 'attempt')) return null;
  const value = Number(item.attempt);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * A node entry's attempt less the times it was only asked again
 * (`asked_again`, 0 when absent): the number its revisions are counted by. A
 * checkpoint whose open choice a driver answered is asked again under a higher
 * attempt, and nothing was revised.
 */
export function revisionAttempt(entry) {
  const asked = isMap(entry) ? Number(entry.asked_again) : 0;
  return Math.max(1, (attemptNumber(entry) ?? 1) - (Number.isInteger(asked) && asked > 0 ? asked : 0));
}

/** The tags a choice may stand under: still to be answered, waiting on a later step, or answered. */
export const CHOICE_TAGS = ['open', 'later', 'resolved'];

/** The words that mark an open choice, in any case, with or without bold around them or around the whole question. */
const CHOICE_MARK = /^(?:(\*\*|__)your choice(?:\1\s*:|\s*:\s*\1)|(\*\*|__)?your choice\s*:)\s*/i;

/** Between a choice's question and its ways, at either end of the text too. */
const WAYS_ARROW = /(?:^|\s+)(?:→|->)(?:\s+|$)/;

/** The mark of a recommended way: the engine recommends none, so it is dropped. A writer's preference is its leaning. */
const RECOMMENDED_MARK = /\s*\(recommended\)\s*$/i;

/** The words the question itself offers beside the ways, so no way may use them. */
const RESERVED_WAYS = ['ask me first', 'go on without choosing', 'more details', 'none of the above', 'unanswered'];

/** How long the words of a choice's name may run. */
const CHOICE_WORDS_MAX = 25;

/** The marked form, as a note tells a writer to spell it. */
export const CHOICE_FORM = 'Your choice: <question>? → <way> — <what it changes> | <way> — <what it changes> | Leaning: <way> — <why>';

/** Inline marks as they may stand between the words of a leaning. */
const MARKS = '[*_`~]*';

/** What stands before a part's words and says nothing of them: a list mark, brackets, quotes, inline marks. */
const PART_OPENING = /^(?:(?:[-+*•]|\d+[.)])\s+)?((?:[*_`~"'“‘«([{]|\s)*)/;

/** The partner of a bracket or quote; an inline mark is its own. */
const PARTNER = { '(': ')', '[': ']', '{': '}', '“': '”', '‘': '’', '«': '»' };

/** The exact mark: "Leaning", or "No leaning" for what is missing, with a colon or a spaced dash after it. */
const LEANING_MARK = new RegExp(`^(no\\s+)?leaning${MARKS}(?:\\s*([:：])|\\s+[—–-]{1,3}(?=${MARKS}(?:\\s|$)))${MARKS}\\s*`, 'i');

/** The exact mark with its colon, apart from the way it is written on to: after a sentence end, a semicolon or a bare bar. */
const TAIL_MARK = new RegExp(`(?:([.!?…]["'”’)]*)\\s+|[;|]\\s*)(?=[*_\`~"'“‘(\\[]*(?:no\\s+)?leaning${MARKS}\\s*[:：])`, 'i');

/** "No … leaning" that ends there or goes on as a remark does; a real way goes on with what leans, or where. */
const LOOSE_NONE = /^no\s+(?:[\p{L}\p{N}'’]+\s+){0,3}leanings?[*_`~"'”’)]*\s*(?:$|[:：,;.!=→([—–]|-+\s|(?:because|yet|either\s+way)(?!\p{L}))/iu;

/** An opening that says lean, leans or leaning, a few words at most before it. */
const LOOSE_LEAN = /^((?:[\p{L}\p{N}'’]+\s+){0,3}?)lean(?:s|ings?)?(?![\p{L}\p{N}]|-\p{L})/iu;

/** What may stand between that and a way it names: how much, a word such as "to", a bracket, punctuation. */
const TOWARD = /^(?:\([^)]*\)|\[[^\]]*\]|[\s:：,;=→—–*_`~"'“‘«(-]|(?:to|towards?|for|is|more|\p{L}+ly)(?!\p{L}))*/iu;

/** What follows the name of a way where the name ends. */
const NAME_END = /^[*_`~"'”’»)\]]*\s*(?:$|[:：,;.!=→([—–]|-+\s|(?:because|since|as|or|and)(?!\p{L}))/iu;

/** Any dash that stands between a way and its reason. */
const SPACED_DASH = /\s[—–-]{1,3}\s/;

/** Bold or emphasis around whole words: a mark inside a word, or one with no partner, belongs to the text. */
const EMPHASIS = /(?<![\p{L}\p{N}])(\*{1,3}|_{1,3})(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}])/gu;

/** A text less its inline markdown marks, its curly quotes straight. */
function unstyled(text) {
  let plain = text.replace(/`/g, '').replace(/[‘’‚‛]/g, '\'').replace(/[“”„‟]/g, '"');
  // Marks stand inside one another, so each pass takes the outer ones.
  for (let before = null; before !== plain;) {
    before = plain;
    plain = plain.replace(EMPHASIS, '$2');
  }
  return plain;
}

/**
 * A choice's question in the words two copies of it are compared by: lower
 * case, spaces collapsed, closing punctuation and inline markdown marks
 * dropped, curly quotes straight.
 */
export function choiceKey(question) {
  return unstyled(String(question ?? '').normalize('NFC')).toLowerCase().replace(/\s+/g, ' ').replace(/[\p{P}\s]+$/u, '').trim();
}

/** What the engine adds to a finding's title when it asks it as a question (`finding-brief`). */
export const FINDING_ASK = ' — how should it be settled?';

/**
 * An asked question in the words a choice is compared by: `choiceKey` of it
 * without `FINDING_ASK`, which the engine added, so a finding asked under its
 * title and a document that marks that title name one choice.
 */
export function askedKey(question) {
  const text = String(question ?? '').trim();
  return choiceKey(text.endsWith(FINDING_ASK) ? text.slice(0, -FINDING_ASK.length) : text);
}

/**
 * The name a choice goes by across the run, `choice-<words>-<hash>`: the
 * question's leading words, left out when it has none in `a-z0-9`, and a hash
 * of `choiceKey`. Always a valid question id, so a later step can ask under it.
 */
export function choiceName(question) {
  const key = choiceKey(question);
  return nameOf('choice', key, key);
}

/** `<kind>-<words>-<hash>`: the leading words of `key`, and a hash of `hashed`. */
function nameOf(kind, key, hashed) {
  const all = key.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  let words = all.slice(0, CHOICE_WORDS_MAX);
  if (all.length > CHOICE_WORDS_MAX && all[CHOICE_WORDS_MAX] !== '-' && words.includes('-')) words = words.slice(0, words.lastIndexOf('-'));
  words = words.replace(/-$/, '');
  return `${kind}-${words ? `${words}-` : ''}${createHash('sha256').update(hashed).digest('hex').slice(0, 8)}`;
}

/**
 * What two items compare by: spacing, case and closing punctuation ignored, so
 * a node restating an earlier node's item word for word is caught. Only that —
 * an item reworded is a different item here.
 */
export function itemKey(text) {
  return text.replace(/\s+/g, ' ').trim().replace(/[.,;:!?…]+$/u, '').toLowerCase();
}

/** What an open point compares by at a later checkpoint: its text and its change, so a new change is a new point. */
export function pointKey({ risk, change }) {
  return `${itemKey(risk)}\n${itemKey(change ?? '')}`;
}

/**
 * The name an open point goes by across the run, `point-<words>-<hash>`: the
 * risk's leading words and a hash of `pointKey`, so the same words with another
 * change get another name. The writer gives it where the point is first
 * recorded; a step that words the point anew sends it as the item's `point`.
 */
export function pointName(risk) {
  return nameOf('point', choiceKey(risk.risk), pointKey(risk));
}

/** What a cause's name looks like (`causeName`): words of a step never do. */
export const CAUSE_NAME = /^cause-(?:[a-z0-9-]+-)?[0-9a-f]{8}$/;

/** The name of a cause sent in words, `cause-<words>-<hash>`: the same words, however spaced or cased, give the same one. */
export function causeName(words) {
  const key = choiceKey(words);
  return nameOf('cause', key, key);
}

/** The name the cause `name` of the run `run` goes by in another run: the same words of two runs are two causes. Its words stay, and the run is only in the hash. */
export function causeFrom(run, name) {
  return nameOf('cause', choiceKey(name).replace(/^cause-/, '').replace(/-?[0-9a-f]{8}$/, ''), `${run}\n${name}`);
}

/** A choice's question as it is shown: ending in a question mark, added when the writer left it out. */
export function questionShown(question) {
  return /[?？؟]["'’”)\]]*$/.test(question) ? question : `${question.replace(/[.:;,\s]+$/, '')}?`;
}

/** One way as written, `<way> — <what it brings>`, or as a typed `{way, brings}`. */
function wayOf(item) {
  const brought = isMap(item) ? oneLine(item.brings) : '';
  const text = oneLine(isMap(item) ? item.way : item).replace(RECOMMENDED_MARK, '');
  const dash = brought === '' ? ` ${text}`.indexOf(' — ') : -1;
  const way = (dash < 0 ? text : text.slice(0, dash)).replace(RECOMMENDED_MARK, '').trim();
  const brings = dash < 0 ? brought : text.slice(dash + 2).trim();
  return { way, ...(brings === '' ? {} : { brings }) };
}

/** The text of one part of a choice's line, a typed way's two halves joined as they are written. */
function partText(item) {
  if (!isMap(item)) return oneLine(item);
  const brings = oneLine(item.brings);
  return `${oneLine(item.way)}${brings === '' ? '' : ` — ${brings}`}`;
}

/** `text` less what `PART_OPENING` takes off its front and the partner of each mark, bracket and quote in that. */
function unwrapped(text) {
  const [all, opening] = PART_OPENING.exec(text);
  return (opening.match(/\*+|_+|`+|~+|["'“‘«([{]/g) ?? []).reduce((rest, mark) => {
    const partner = PARTNER[mark] ?? mark;
    // One round the whole part closes at its end; an inline mark is closed by the first run of its own length.
    const own = [...rest.matchAll(/\*+|_+|`+|~+/g)].find(([run]) => run === partner);
    const at = !/[*_`~]/.test(mark) && rest.endsWith(partner) ? rest.length - 1 : own?.index ?? rest.indexOf(partner);
    return at < 0 ? rest : `${rest.slice(0, at)}${rest.slice(at + partner.length)}`;
  }, text.slice(all.length)).trim();
}

/**
 * Whether `rest`, what follows a word that says a leaning, names one of the
 * ways `names`: after nothing but words and marks such as `TOWARD` has, or a
 * few words on, before any dash or colon, spelled with the way's own capital.
 * "Leaning shelves" beside a way "Shelves" names none.
 */
function namesOne(rest, names) {
  return names.flatMap(name => [name, ...shortNames(name)]).map(unstyled).filter(name => name !== '').some(name => {
    for (let at = rest.toLowerCase().indexOf(name.toLowerCase()); at >= 0; at = rest.toLowerCase().indexOf(name.toLowerCase(), at + 1)) {
      const before = rest.slice(0, at);
      if (/[\p{L}\p{N}]$/u.test(before) || !NAME_END.test(rest.slice(at + name.length))) continue;
      if (/[^\s*_`~]/.test(before) && TOWARD.exec(before)[0] === before) return true;
      if (/^\p{Lu}/u.test(name) && rest.startsWith(name, at) && /^(?:\s*[\p{L}'’]+){0,4}[\s*_`~"'“‘]*$/u.test(before)) return true;
    }
    return false;
  });
}

/**
 * One part of a choice's line as the leaning it is, or null for a way: `{said}`
 * (`<way> — <why>`) or `{missing}` under the exact mark, `{loose}`, its own
 * words, when it is worded another way. `names` are the other parts' ways,
 * which a loose one is judged by. `doubt` is set where a way could read so
 * too: never where it opens with "no" or "my", names one of the others, or goes
 * on with a colon or "to".
 */
function leaningPart(text, names) {
  const body = unwrapped(text.startsWith('<') ? text.replace(/<\/?(?:b|strong|em|i|u|code)>/gi, '') : text);
  const exact = LEANING_MARK.exec(body);
  if (exact) {
    const said = body.slice(exact[0].length).trim();
    const naming = !exact[1] && namesOne(`: ${said}`, names);
    return { ...(exact[1] ? { missing: said } : { said }), doubt: !exact[1] && exact[2] === undefined && !naming };
  }
  if (/^no\s+leaning[*_`~.]*$/i.test(body)) return { missing: '' };
  if (LOOSE_NONE.test(body)) return { loose: text };
  const lean = LOOSE_LEAN.exec(body);
  if (lean === null) return null;
  const rest = body.slice(lean[0].length);
  const naming = namesOne(rest, names);
  // Naming no way, it is one still when it says so itself: my, a colon, "to". Speaking of the writer or standing alone, it may be a way.
  const sure = naming || /^(?:my|our)\s/i.test(lean[1]) || /[:：]/.test(TOWARD.exec(rest)[0]) || (lean[1] === '' && /^[*_`~\s]*(?:to|towards?)(?!\p{L})/iu.test(rest));
  const own = sure || /^(?:i|we)\s/i.test(lean[1]) || (lean[1] === '' && /^[*_`~.\s]*$/.test(rest));
  return own ? { loose: text, doubt: !sure } : null;
}

/** `item`, a way as text or typed, less an exact leaning written on at its end, and that leaning's text; null without one. */
function withoutTail(item) {
  const key = !isMap(item) ? null : oneLine(item.brings) === '' ? 'way' : 'brings';
  const text = oneLine(key === null ? item : item[key]);
  const mark = TAIL_MARK.exec(text);
  const own = mark === null ? '' : `${text.slice(0, mark.index)}${mark[1] ?? ''}`.replace(/[\s\\|;]+$|(?<!\.)\.$/, '');
  return own === '' ? null : { item: key === null ? own : { ...item, [key]: own }, text: text.slice(mark.index + mark[0].length) };
}

/**
 * The parts of a choice's line, as text or typed, told apart as
 * `{ways, leanings}`, each leaning as `leaningPart` reads it with its `text`.
 * The one place that tells a leaning from a way. Where fewer than two ways
 * would be left, a part in doubt is a way after all. One that names another way
 * or says there is no leaning never is: the line then has too few ways.
 */
function toldApart(items) {
  const named = items.map(item => wayOf(item).way);
  const parts = items.map((item, at) => ({ item, text: partText(item), leaning: leaningPart(partText(item), named.filter((_, other) => other !== at)) }));
  const isWay = part => part.leaning === null && part.text !== '';
  const last = parts.findLast(isWay);
  const cut = last ? withoutTail(last.item) : null;
  if (cut) {
    last.item = cut.item;
    parts.push({ text: cut.text, leaning: leaningPart(cut.text, []) });
  }
  const count = () => new Set(parts.filter(isWay).map(({ item }) => wayOf(item).way.toLowerCase())).size;
  for (const part of parts.filter(({ leaning }) => leaning?.doubt)) {
    if (count() < 2) part.leaning = null;
  }
  return { ways: parts.filter(isWay).map(({ item }) => item), leanings: parts.filter(({ leaning }) => leaning !== null).map(({ text, leaning }) => ({ ...leaning, text })) };
}

/** The ways of a choice as recorded that read as a leaning, by their words: `toldApart` kept them only for want of another way. */
export function waysInDoubt(ways) {
  return ways.filter((way, at) => leaningPart(partText(way), ways.filter((_, other) => other !== at).map(each => each.way)) !== null).map(({ way }) => way);
}

/** A leaning's reason less the "because" it is shown after. */
const reasonOf = text => oneLine(text).replace(/^because\s+/i, '');

/** The ways of `ways` that read as `words`, spacing, case, marks and closing punctuation aside. */
const waysNamed = (words, ways) => {
  const key = choiceKey(oneLine(words).replace(RECOMMENDED_MARK, ''));
  const named = key === '' ? [] : ways.filter(each => choiceKey(each.way) === key);
  // Quotes round the way are the writer's, unless the way itself has them.
  const quoted = named.length ? null : /^["'«](.+?)["'»]?$/.exec(key);
  return quoted ? ways.filter(each => choiceKey(each.way) === choiceKey(quoted[1])) : named;
};

/** What a way is called in short: its words before each colon, semicolon, comma or bracket of its own; the colon of 21:30 is none. */
const shortNames = way => [...way.matchAll(/[;；(（]|[:,](?=\s)|[：，]/g)].map(({ index }) => way.slice(0, index).trim()).filter(name => choiceKey(name) !== '');

/** The ways a leaning's words name: `waysNamed`, else those called so in short (`shortNames`). Only one is a clear answer. */
const waysMeant = (words, ways) => {
  const named = waysNamed(words, ways);
  return named.length ? named : ways.filter(each => waysNamed(words, shortNames(each.way).map(way => ({ way }))).length > 0);
};

/** What the fault of a loosely worded leaning opens with. */
export const LOOSE_FAULT = 'reads "';

/** The faults of a leaning, each the words a warning says after the choice's question. */
export const LEANING_FAULTS = {
  way: (words, ways) => {
    const listed = each => each.map(({ way }) => `"${way}"`).join(', ');
    const meant = waysMeant(words, ways);
    if (words === '') return 'names no way';
    return meant.length > 1 ? `names "${words}", which fits more than one of its ways (${listed(meant)})` : `names "${words}", which is none of its ways (${listed(ways)})`;
  },
  reason: way => `names "${way}" and gives no reason`,
  missing: () => 'says there is none, and not what is missing to lean to one',
  twice: () => 'is given twice',
  loose: texts => `${LOOSE_FAULT}${texts.join('" and "')}", which is not how one is written (if that is a way, word it so that it does not read as a leaning)`,
  id: (id, before, now) => `names ${id}, which is "${before}" in the run's record and "${now}" here`,
  gone: (before, ways) => `named "${before}" in an earlier copy, and none of its ways reads so now (${ways.map(each => `"${each.way}"`).join(', ')})`,
};

/** `{leaning: {way, reason}}` for the way `named`, or the fault of one that gives no reason. */
function leansTo(named, reason) {
  const why = reasonOf(reason);
  return why === '' ? { leaningFault: LEANING_FAULTS.reason(named.way) } : { leaning: { way: named.id, reason: why } };
}

/** A leaning as `leaningPart` gives it, read against `ways`: the way's own words may hold a dash, so each is tried and the longest way stands. */
function leaningOfPart(part, ways) {
  if (part.loose !== undefined) return { leaningFault: LEANING_FAULTS.loose([part.loose]) };
  if (part.missing !== undefined) return part.missing === '' ? { leaningFault: LEANING_FAULTS.missing() } : { leaning: { missing: part.missing } };
  // "Once, because …" is how a question says it, so a copy of that reads too.
  for (const split of [...part.said.matchAll(/\s[—–-]{1,3}(?=\s)|,?\s+because(?=\s)/gi)].reverse()) {
    const named = waysMeant(part.said.slice(0, split.index), ways);
    if (named.length === 1) return leansTo(named[0], part.said.slice(split.index + split[0].length));
  }
  const whole = part.said.replace(/\s*—$|\s[—–-]{1,3}$/, '');
  const named = waysMeant(whole, ways);
  return { leaningFault: named.length === 1 ? LEANING_FAULTS.reason(named[0].way) : LEANING_FAULTS.way(whole.split(SPACED_DASH)[0], ways) };
}

/**
 * The leaning of a choice as `{leaning}`, `{leaningFault}`, or neither: the
 * typed `sent` when there is one, else the marked `parts` of its line. `ways`
 * is the choice's ways as read, `ids` the id each was sent under, by the id it
 * has here. A typed way is named by its words, or by its id: the one it was
 * sent under where the ways carry ids, else its place in the order written.
 */
function leaningOf(sent, parts, ways, ids) {
  // One worded loosely may be a way after all, so its words are told of whatever else was sent.
  const loose = parts.filter(part => part.loose !== undefined);
  if (loose.length) return { leaningFault: LEANING_FAULTS.loose(loose.map(part => part.loose)) };
  if (sent === null) return {};
  if (sent === undefined) {
    if (parts.length === 0) return {};
    return parts.length > 1 ? { leaningFault: LEANING_FAULTS.twice() } : leaningOfPart(parts[0], ways);
  }
  if (!isMap(sent)) return leaningOfPart(leaningPart(oneLine(sent), ways.map(each => each.way)) ?? { said: oneLine(sent) }, ways);
  const words = oneLine(sent.way);
  if (words === '') {
    const missing = oneLine(sent.missing);
    return missing === '' ? { leaningFault: LEANING_FAULTS.missing() } : { leaning: { missing } };
  }
  const named = waysMeant(words, ways);
  if (named.length === 1) return leansTo(named[0], sent.reason);
  const byId = ways.filter(each => (ids.size ? ids.get(each.id) : each.id) === words);
  return byId.length === 1 ? leansTo(byId[0], sent.reason) : { leaningFault: LEANING_FAULTS.way(words, ways) };
}

/**
 * The leaning of an earlier copy, whose ways were `before`, for a copy whose
 * ways are `ways`: `{leaning}` naming the way that has the same words, or
 * `{leaningFault}` when none has, since an id only counts the written order. A
 * way called so in short is another way here: its words were changed.
 */
export function keptLeaning(leaning, before, ways) {
  if (leaning.way === undefined) return { leaning };
  const words = before.find(each => each.id === leaning.way)?.way ?? leaning.way;
  const named = waysNamed(words, ways);
  return named.length === 1 ? { leaning: { ...leaning, way: named[0].id } } : { leaningFault: LEANING_FAULTS.gone(words, ways) };
}

/** The different ways among the parts `items` of a choice's line, each `{id, way, brings?}`, with the `ids` typed ones came with and what else the line says (`toldApart`). */
function waysAmong(items) {
  const seen = new Set();
  const ids = new Map();
  const told = toldApart(items);
  const ways = told.ways.map(item => ({ item, read: wayOf(item) })).filter(({ read: { way } }) => {
    const key = way.toLowerCase();
    if (key === '' || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(({ item, read }, index) => {
    const id = `way-${index + 1}`;
    if (isMap(item) && oneLine(item.id) !== '') ids.set(id, oneLine(item.id));
    return { id, ...read };
  });
  return { ways, ids, told };
}

/** The first of `ways` that the question tool's own answers are called by. */
const reservedAmong = ways => ways.find(({ way }) => RESERVED_WAYS.includes(way.toLowerCase()));

/**
 * A question and its ways as `{question, ways, leaning?, leaningFault?}`, or
 * `{malformed}` saying what keeps them from being a choice. A part of the line
 * marked as the leaning is never a way, and one that cannot be used
 * (`leaningFault`) leaves the choice as it is.
 */
function choiceFrom(question, items, { sent = undefined, parts = [] } = {}) {
  if (choiceKey(question) === '') return { malformed: 'asks no question' };
  const { ways, ids, told } = waysAmong(items);
  if (ways.length === 0) return { malformed: 'names no ways' };
  if (ways.length < 2) return { malformed: 'names fewer than two ways' };
  const taken = reservedAmong(ways);
  if (taken) return { malformed: `uses "${taken.way}" as a way, which the question itself offers` };
  return { question, ways, ...leaningOf(sent, [...parts, ...told.leanings], ways, ids) };
}

/** `text` split at its mark into the question and what follows the arrow, or null when it is not marked. */
function markedParts(text) {
  const folded = oneLine(text);
  const mark = CHOICE_MARK.exec(folded);
  if (!mark) return null;
  let rest = folded.slice(mark[0].length);
  // Bold opened before the words and closed later, round the question or the whole item.
  if (mark[2]) rest = rest.replace(mark[2], '');
  const arrow = WAYS_ARROW.exec(rest);
  return {
    question: (arrow ? rest.slice(0, arrow.index) : rest).trim(),
    ways: arrow ? ` ${rest.slice(arrow.index + arrow[0].length)} `.split(/\s\|(?=\s)/) : [],
  };
}

/**
 * The marked form of an open product choice (`CHOICE_FORM`), read from one item's text, a document's or the record's:
 * `{question, ways: [{id, way, brings?}], leaning?}`, `{malformed: <reason>}` when it is
 * marked and does not read, or null when it is not marked at all. `leaning` is
 * `{way, reason}`, the way's id, or `{missing}`; one that cannot be used is
 * left out, with why in `leaningFault`.
 */
export function parseChoice(text) {
  const parts = markedParts(text);
  return parts === null ? null : choiceFrom(parts.question, parts.ways);
}

/**
 * The choice a typed risk holds, its ways in `ways` or the whole form in
 * `risk`, read as `parseChoice` reads a text. A `leaning` of its own, null
 * included, stands before one written in a text.
 */
function typedChoice(item) {
  const sent = item.leaning;
  const marked = markedParts(item.risk);
  if (!Object.hasOwn(item, 'ways') || item.ways === null) return marked === null ? null : choiceFrom(marked.question, marked.ways, { sent });
  const ways = Array.isArray(item.ways) ? item.ways : [];
  const parts = (marked?.ways ?? []).map(text => leaningPart(oneLine(text), ways.map(way => wayOf(way).way))).filter(part => part !== null);
  return choiceFrom(marked?.question ?? oneLine(item.risk), ways, { sent, parts });
}

/** The question a typed risk is marked with, whether or not its ways read; null when it is not marked. */
export function markedQuestion(item) {
  return isMap(item) && typeof item.risk === 'string' ? markedParts(item.risk)?.question ?? null : null;
}

/**
 * What a person is told of a line marked as their choice that could not be
 * asked (`parseChoice` reads it as `malformed`): `{question, why}`, or null when
 * it can be, or asks no question.
 */
export function notAskable(text) {
  const parts = markedParts(taggedText(text).text);
  if (parts === null || !choiceFrom(parts.question, parts.ways).malformed || choiceKey(parts.question) === '') return null;
  const { ways } = waysAmong(parts.ways);
  const words = way => unstyled(way).replace(/[\s.]+$/, '');
  const why = ways.length === 0 ? 'no option was given'
    : ways.length === 1 ? `only one option was given: ${words(ways[0].way)}`
      : `one of its options was "${words(reservedAmong(ways).way)}", which the question itself offers`;
  return { question: questionShown(unstyled(parts.question)), why };
}

/** The words a risk asks a choice in, by which another copy of it is known (`choiceKey`): its question, also of a marked one with too few ways, and its first sentence. */
export function askedKeys(item) {
  const read = riskOf(item);
  if (read === null) return [];
  const text = markedParts(read.risk)?.question ?? read.risk;
  return [text, firstSentence(text)].map(choiceKey).filter(key => key !== '');
}

/** The leaning an item with no ways brings: the typed one, null for one withdrawn, or the marked words that stand where the ways would; undefined when there is none. */
export function leaningAlone(item) {
  if (isMap(item) && Object.hasOwn(item, 'leaning')) return item.leaning;
  const read = riskOf(item);
  const ways = markedParts(read.change ? `${read.risk} → ${read.change}` : read.risk)?.ways.map(oneLine).filter(way => way !== '') ?? [];
  return ways.length === 1 && leaningPart(ways[0], []) !== null ? ways[0] : undefined;
}

/**
 * A typed risk marked as a choice whose ways stand in its `change`, as an item
 * lifted from a document's `<risk> → <what would change>` leaves them, with
 * the ways under `ways`, a leaning among them under `leaning`, and no
 * `change`; any other item as given.
 */
export function withWaysOfChange(item) {
  if (!isMap(item) || !CHOICE_TAGS.includes(item.tag ?? 'open') || (item.ways ?? null) !== null) return item;
  const parts = typeof item.risk === 'string' ? markedParts(item.risk) : null;
  if (parts === null || parts.ways.some(way => way.trim() !== '')) return item;
  const read = parseChoice(`${item.risk.replace(/\s*(?:→|->)\s*$/, '')} → ${oneLine(item.change)}`);
  if (read.malformed) return item;
  const { change: _change, ...rest } = item;
  // The marked part goes along as written, so one that cannot be used is still told of.
  const leanings = toldApart(` ${oneLine(item.change)} `.split(/\s\|(?=\s)/)).leanings.map(({ text }) => text);
  return { ...rest, risk: read.question, ways: [...read.ways.map(({ id: _id, ...way }) => way), ...leanings] };
}

/** A recorded string's text past its leading tag or slug key, and the tag it reads as. */
function taggedText(item) {
  const text = oneLine(item);
  const prefix = RISK_PREFIX.exec(text);
  if (prefix) return { tag: PREFIX_TAG[prefix[1].toLowerCase().replace('-', '')], text: text.slice(prefix[0].length).trim() };
  if (SLUG_KEY.test(text)) return { tag: 'open', text: text.replace(SLUG_KEY, '') };
  return { tag: RESOLVED_NOTE.test(text) ? 'resolved' : 'open', text };
}

/**
 * The choice a risk item is marked as, whichever of its spellings it came in
 * and beside the item's `tag`: `{tag, question, ways, leaning?, leaningFault?}`, `{tag, malformed}`, or
 * null for an item that is no choice. One under a tag that is neither open,
 * later nor resolved is settled another way, and reads as no choice.
 */
export function markedChoice(item) {
  const plain = typeof item === 'string';
  if (!plain && (!isMap(item) || oneLine(item.risk) === '')) return null;
  const { tag, text } = plain ? taggedText(item) : item;
  if (RISK_TAGS.includes(tag) && !CHOICE_TAGS.includes(tag)) return null;
  const read = plain ? parseChoice(text) : typedChoice(item);
  return read === null ? null : { tag, ...read };
}

/** What the point `item`, tagged `tag`, says of itself in `RISK_MARK_KEYS`, and who could settle a settled one. */
function marksOfRisk(item, tag) {
  const said = {};
  const take = (key, values) => {
    const value = typeof item[key] === 'string' ? oneLine(item[key]) : '';
    if (value !== '' && (values === null || values.includes(value))) said[key] = value;
  };
  take('harm', RISK_HARMS);
  const ahead = tag === 'open' || tag === 'later';
  if (ahead) take('left', RISK_LEFTS);
  if (ahead || tag === 'resolved') take('no_choice', null);
  if (tag !== 'resolved') return said;
  take('proof', null);
  if (isMap(item.answered) && ['step', 'question_id', 'answer'].every(key => typeof item.answered[key] === 'string' && oneLine(item.answered[key]) !== '')) said.answered = item.answered;
  if (said.proof !== undefined || said.answered !== undefined) take('settled_by', RISK_SETTLERS);
  return said;
}

/**
 * One risk item as `{risk, tag, change}`, or null when it holds no text. A
 * string's leading tag says what it is, and one with no tag reads `open`: that
 * may feed a revise suggestion, but it is never hidden. The part after the
 * arrow is the change that would resolve it. A `later` item carries `step`,
 * the id of the step that settles it, beside the three; one naming no step
 * reads `open`, since nothing says who settles it. An `open` item carries, when
 * it names them, `option` — the gate option that settles it — and `note`, the
 * note that option would send.
 *
 * A well-formed choice (`markedChoice`) reads the same from all its spellings:
 * `risk` is its question, `ways` the ways and `choice` its name, with `answer`
 * and `left_open` when the writer recorded them. A malformed one reads as the
 * ordinary risk it is. `leaning` is there when the writer gave one that can be used. A typed item that is no choice carries its `point`, the
 * open point's name (`pointName`), when it has one: for comparing, never shown.
 * An open one that is no choice carries what it says of `RISK_WEIGHT_KEYS`, a
 * value on no list left out, and any that is no choice what `marksOfRisk` reads.
 */
export function riskOf(item) {
  const marked = markedChoice(item);
  const choice = marked === null || marked.malformed ? null : marked;
  if (typeof item === 'string') {
    if (oneLine(item) === '') return null;
    const { tag, text } = taggedText(item);
    if (choice) return { risk: choice.question, tag, change: null, ways: choice.ways, choice: choiceName(choice.question), ...(choice.leaning ? { leaning: choice.leaning } : {}) };
    const [risk, ...rest] = text.split(CHANGE_ARROW);
    const change = rest.join(' ').trim();
    return { risk: risk.trim(), tag, change: change === '' ? null : change };
  }
  if (!isMap(item)) return null;
  const risk = oneLine(item.risk);
  if (risk === '') return null;
  const change = oneLine(item.change);
  const step = item.tag === 'later' ? oneLine(item.step) : '';
  const tag = RISK_TAGS.includes(item.tag) && (item.tag !== 'later' || step !== '') ? item.tag : 'open';
  const settling = {};
  if (tag === 'open') {
    for (const key of ['option', 'note']) {
      const value = oneLine(item[key]);
      if (typeof item[key] === 'string' && value !== '') settling[key] = value;
    }
  }
  const held = {};
  if (choice) {
    held.ways = choice.ways;
    held.choice = oneLine(item.choice) || choiceName(choice.question);
    if (choice.leaning) held.leaning = choice.leaning;
    if (oneLine(item.answer) !== '') held.answer = oneLine(item.answer);
    if (item.left_open === true) held.left_open = true;
  } else {
    if (typeof item.point === 'string' && oneLine(item.point) !== '') held.point = oneLine(item.point);
    // The question a person accepted this risk under, the state writer's to say.
    if (tag === 'tradeoff' && typeof item.accepted === 'string' && oneLine(item.accepted) !== '') held.accepted = oneLine(item.accepted);
    for (const key of tag === 'open' && marked === null ? RISK_WEIGHT_KEYS : []) {
      const value = typeof item[key] === 'string' ? oneLine(item[key]) : '';
      if (value !== '' && (RISK_WEIGHT_VALUES[key]?.includes(value) ?? true)) held[key] = value;
    }
    if (marked === null) Object.assign(held, marksOfRisk(item, tag));
  }
  return {
    risk: choice ? choice.question : risk, tag, change: change === '' ? null : change, ...(tag === 'later' ? { step } : {}), ...settling, ...held,
  };
}

/**
 * One fix a node applied without asking as `{finding, change}` — what was
 * wrong and what changed — or null when it names neither. A string is the
 * change alone, as a fix loop's own log wrote it. A fix that changed a
 * requirement of the specification names it in `requirement`, an id or a
 * list of ids, returned as a list and left out when the item names none.
 */
export function fixOf(item) {
  if (typeof item === 'string') {
    const change = oneLine(item);
    return change === '' ? null : { finding: null, change };
  }
  if (!isMap(item)) return null;
  const finding = oneLine(item.finding);
  const change = oneLine(item.change);
  if (finding === '' && change === '') return null;
  const ids = (Array.isArray(item.requirement) ? item.requirement : [item.requirement])
    .map(id => (typeof id === 'string' || typeof id === 'number' ? String(id).trim() : ''))
    .filter(id => id !== '');
  return { finding: finding === '' ? null : finding, change: change === '' ? null : change, ...(ids.length ? { requirement: ids } : {}) };
}

/**
 * One artifact entry as `{path, label, html, role}` beside whatever else it
 * carries, or null when it names no file. A bare string in this field is a path
 * — the only thing it has ever meant — and the optional fields take null rather
 * than a guess derived from the path.
 */
export function artifactOf(entry) {
  if (isMap(entry)) return entry;
  if (typeof entry !== 'string') return null;
  return { path: entry, label: null, html: null, role: null };
}

/** A decision as a reader shows it: its text, and its rationale after a dash. */
export function decisionText(decision) {
  const rationale = oneLine(decision.rationale);
  return rationale ? `${decision.decision} — ${rationale}` : decision.decision;
}

/**
 * A risk as a reader shows it: its text, and the change after the arrow. A
 * choice is shown in its whole marked form, so every plain reader names the
 * ways and, until a person answered it, the leaning.
 */
export function riskText(risk) {
  if (risk.ways) {
    const ways = risk.ways.map(({ way, brings }) => (brings ? `${way} — ${brings}` : way));
    return `Your choice: ${questionShown(risk.risk)} → ${[...ways, ...leaningAsWritten(risk)].join(' | ')}`;
  }
  return risk.change ? `${risk.risk} → ${risk.change}` : risk.risk;
}

/** The last part of a choice's line, as a list: which way its step leans to, or what is missing; empty when it says neither or a person answered it. */
function leaningAsWritten({ leaning, ways, tag, answer }) {
  if (!leaning || tag === 'resolved' || answer !== undefined) return [];
  if (leaning.missing !== undefined) return [`No leaning: ${leaning.missing}`];
  const named = ways.find(each => each.id === leaning.way);
  return named === undefined ? [] : [`Leaning: ${named.way} — ${leaning.reason}`];
}

/** Words that open a sentence and are no name, so they go small after "because". */
const SMALL_OPENING = /^(?:The|An?|It|Its|This|That|These|Those|They|There|Their|No|Nobody|Nothing|Every|Each|Most|Only|With|Without|When|If)(?=\s)/;

/**
 * The leaning of the choice `{ways, leaning}` as a sentence for a person, or
 * null when its step wrote none: which way and why, or what is missing to lean
 * to one. `brief` leaves the reason to More details, for a question with no
 * room for it.
 */
export function leaningSentence({ ways, leaning }, { brief = false } = {}) {
  const closed = text => (/[.!?]["'’”)\]]*$/.test(text) ? text : `${text}.`);
  if (!leaning) return null;
  if (leaning.missing !== undefined) return brief ? 'No leaning: what is missing is under More details.' : closed(`No leaning: ${leaning.missing}`);
  const named = ways.find(each => each.id === leaning.way);
  if (named === undefined) return null;
  return brief ? `${closed(`Leaning: ${named.way}`)} The reason is under More details.`
    : closed(`Leaning: ${named.way}, because ${leaning.reason.replace(SMALL_OPENING, word => word.toLowerCase())}`);
}

/** A risk's tag as one line of text names it: a `later` item with its step, `later (<step>)`. */
export function riskTagText(risk) {
  return risk.tag === 'later' && risk.step ? `later (${risk.step})` : risk.tag;
}

/** A fix as a reader shows it: what was wrong, and what changed after the arrow. */
export function fixText(fix) {
  if (fix.finding && fix.change) return `${fix.finding.replace(/\.$/, '')} → ${fix.change}`;
  return fix.finding ?? fix.change ?? '';
}

/**
 * A summary entry's one *Done* sentence: its `headline`, else the first
 * sentence of its `summary`, cut at a word to `HEADLINE_MAX`. '' when it has
 * neither.
 */
export function headlineOf(entry) {
  if (!isMap(entry)) return '';
  const own = oneLine(entry.headline);
  if (own !== '') return own;
  return clipWords(firstSentence(oneLine(entry.summary)), HEADLINE_MAX);
}

/**
 * `text` up to the end of its first sentence. A dash ends no sentence, so
 * `recommend stop: critical — <reason>` keeps the reason; nor does the stop of
 * an abbreviation.
 */
export function firstSentence(text) {
  for (const match of text.matchAll(SENTENCE_END)) {
    if (ABBREVIATION.test(text.slice(0, match.index))) continue;
    return text.slice(0, match.index + match[0].length).trimEnd();
  }
  return text;
}

/**
 * A headline folded onto one line and fitted to `HEADLINE_MAX`: the whole
 * sentences that fit, else the first sentence cut at a word. The writer applies
 * it to a headline that spans lines or runs long rather than refusing the write
 * over its layout; the same text, unchanged, when it already fits.
 */
export function fittedHeadline(text) {
  const folded = oneLine(text);
  if ([...folded].length <= HEADLINE_MAX) return folded;
  let fitted = '';
  for (const match of folded.matchAll(SENTENCE_END)) {
    if (ABBREVIATION.test(folded.slice(0, match.index))) continue;
    const upTo = folded.slice(0, match.index + match[0].length).trimEnd();
    if ([...upTo].length > HEADLINE_MAX) break;
    fitted = upTo;
  }
  return fitted !== '' ? fitted : clipWords(firstSentence(folded), HEADLINE_MAX);
}

/** `text` cut at a word to at most `max` characters, an ellipsis marking the cut. */
export function clipWords(text, max) {
  if (text.length <= max) return text;
  let cut = text.slice(0, max - 1);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const word = cut.lastIndexOf(' ');
  return `${(word > max / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}
