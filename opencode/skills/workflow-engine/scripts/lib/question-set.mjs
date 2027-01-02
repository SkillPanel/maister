/**
 * A question set: every question a node asks inside itself, carried to the
 * operator as one `kind: question` request and folded back as one decision per
 * question.
 *
 * Why this module exists. A question asked inside a node used to reach nobody
 * under a driver: the node took the default its prose names, because a request
 * was gate-shaped and no request kind carried a question. A driver that lists
 * `question-sets` (`driver.mjs`) can now carry them, and two verbs meet the set
 * from opposite ends — `gate-brief` builds the request from the node's set, and
 * the state writer folds the answer file back into the node's decisions. Both
 * read the set the same way, so the rules live here once: what a valid set is,
 * what the checkpoint holds, and what an answer means.
 *
 * Rounds. A node asks everything it can form at its first asking point in one
 * request, and may send a follow-up set only for questions an answer raised:
 * at most `ROUNDS_MAX` requests in one node attempt, each carrying its `round`
 * (`roundsAsked` counts the ones answered). The questions in one set are never
 * capped here: the four-question limit belongs to the terminal picker, which
 * splits a long set across several calls in one turn, and never to the request.
 *
 * Pure: no I/O. Zero dependencies beyond the checkpoint, display, evidence,
 * item and policy helpers.
 */

import { agyQuestion, codexQuestion, flowLine, markedLabel, openChoices, opencodeQuestion, unmarked, unrecommended } from './checkpoint.mjs';
import {
  CHECKPOINT_KIND, CHECKPOINT_VERSION, QUESTION_ADDRESSEES, QUESTION_ANSWER_REWORK, QUESTION_SUBJECT, QUESTION_SUBJECT_KINDS, SUBJECT_ABOUT_CHARS, SUBJECT_ABOUT_WORDS, canonicalKeys,
} from './interface-shapes.mjs';
import { HEADER_MAX, distinctHeaders, fittedHeader, humanize, wordsHeader } from './display.mjs';
import { citesKey, evidenceKey, sketchKeys } from './evidence.mjs';
import { attemptNumber, decisionOf, isHostAnswer, oneLine, provenanceOf } from './items.mjs';
import { FAMILY_NAME } from './policy.mjs';
import { earlierLine } from './reopened.mjs';

/**
 * The refusal a question-set check answers with when a fault has a code of its
 * own: a carried `triage` that is not an object with a `class`. Every other
 * fault keeps the caller's own code.
 */
export const QUESTION_SET_REFUSALS = { triage: 'question-triage-invalid' };

/** How much of a refused triage value the refusal quotes. */
const TRIAGE_QUOTE_CHARS = 60;

/**
 * Why a carried triage cannot be read, or null when it can: a plain object
 * whose `class` is a non-empty string. A decision's id sent in its place is
 * the fault this names.
 */
function triageFault(triage) {
  if (isMap(triage) && typeof triage.class === 'string' && triage.class.trim() !== '') return null;
  let quoted = JSON.stringify(triage) ?? String(triage);
  if (quoted.length > TRIAGE_QUOTE_CHARS) quoted = `${quoted.slice(0, TRIAGE_QUOTE_CHARS - 1)}…`;
  return `"triage" must be an object with a "class", {"version": 1, "class": "<class>"} as the engine's question rules give it, not ${quoted}; `
    + 'a decision\'s id is never a triage: send the question with no "triage", or with that object';
}

/**
 * The keys a question may carry; any other is a typo the operator would never
 * see answered. `evidence`, `cites`, `sketches` and `gallery` are carried as
 * written and never refused here: the brief checks them against the disk
 * (`evidence.mjs`), and a path, cite or sketch it drops costs the question nothing. `family` is the policy family the node proposes for
 * the question, read only by the classing write (`question-triage.mjs`).
 * `triage` is the stricter reading a step carries: checked here for its shape,
 * an object with a `class` (`triageFault`), and classed by the same write.
 * `reader` is the verdict a second reader gave on that proposal: an object with
 * exactly `verdict` and `reason`, checked here and read only by the same write.
 * `addressee` says who the question is for when that is not the step's own
 * person (`QUESTION_ADDRESSEES`); `addressed` decides whether it is kept.
 * `subject` says what the question is about (`QUESTION_SUBJECT`), for a driver
 * to route by; checked by `subjectFault` and kept as written, with no reader.
 */
const QUESTION_KEYS = ['id', 'header', 'question', 'why', 'multi_select', 'allow_other', 'options', 'default', 'triage', 'family', 'reader', 'addressee', 'subject', 'details', 'evidence', 'cites', 'sketches', 'gallery'];

/**
 * The sentence a question for the technical person carries where one person
 * answers everything: in a session nothing routes it, so the question says
 * what kind of choice it is. The in-node questions reference quotes it.
 */
export const TECHNICAL_NOTE = 'A technical choice: it shapes how this is built, not what the product does or who may do it.';

/**
 * The question id rule: a lower-case letter first, then lower-case letters,
 * digits and hyphens, 2 to 41 characters in all — a node id's own shape, since
 * a request, a decision and a policy row key on it. An id the engine composes
 * (`<node>-findings-<finding id>`, `convergence-decisions-<area id>`) keeps it
 * whole, so its builders judge the part they are given against it too.
 */
export const QUESTION_ID = /^[a-z][a-z0-9-]{1,40}$/;

/** The longest question id the rule admits. */
export const QUESTION_ID_MAX = 41;

/** The rule in words, as a refusal states it. */
export const QUESTION_ID_RULE = 'a question id starts with a lower-case letter, then lower-case letters, digits and hyphens, 2 to 41 characters in all';

/** The keys a reader's verdict carries, and the two values its verdict may take. */
const READER_KEYS = ['verdict', 'reason'];
const READER_VERDICTS = ['agree', 'raise'];

/**
 * The keys an option may carry. `person_act` marks an option whose answer says
 * a person did something outside the run — copied, uploaded, approved, fixed,
 * installed, signed in. Only a person may take it, so it is never recommended
 * and never a default, and a question offering one is never settled by the run
 * (`question-triage.mjs`). The node declares it: the meaning of a label is
 * not something this module guesses at.
 */
const OPTION_KEYS = ['id', 'label', 'description', 'recommended', 'person_act'];

/**
 * The keys the set itself may carry, beside its questions. `reopened` — the
 * ids of the set's questions a change reopened — lives only in the patch file:
 * the gate brief reads it for its re-ask check, and no request or checkpoint
 * carries it.
 */
const SET_KEYS = ['ask', 'headline', 'questions', 'reopened'];

/**
 * The option id an answer in the operator's own words is recorded under: a
 * first question answered `{other}` sends it as the request's `option`. An
 * option of that id could not be told apart from such an answer.
 */
const OTHER_ID = 'other';

/** The fewest options a question offers: one option is no choice. */
const OPTIONS_MIN = 2;

/** Between the labels of a multi-select answer, as a decision reads it. */
const LABEL_JOIN = ', ';

/**
 * The question requests one node attempt may send: the first, which carries
 * everything the node can form there, and two follow-up rounds for questions
 * only an answer raised. A question past the last round takes its named default.
 */
export const ROUNDS_MAX = 3;

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim() !== '';
const isLine = value => isText(value) && !/[\r\n]/.test(value);

/**
 * Why `value` is not a usable question subject, or null when it is: an object
 * of `QUESTION_SUBJECT`'s keys, `kind` one of `QUESTION_SUBJECT_KINDS`, and
 * `about`, required for `role`, one line of at most `SUBJECT_ABOUT_WORDS`
 * words and `SUBJECT_ABOUT_CHARS` characters. Shared with the areas file's check.
 */
export function subjectFault(value) {
  if (!isMap(value)) return 'must be an object with "kind" and, for a role, "about"';
  const extra = Object.keys(value).filter(key => !Object.hasOwn(QUESTION_SUBJECT, key));
  if (extra.length) return `takes only "kind" and "about", not ${extra.map(key => `"${key}"`).join(', ')}`;
  if (!QUESTION_SUBJECT_KINDS.includes(value.kind)) return `"kind" must be ${QUESTION_SUBJECT_KINDS.map(each => `"${each}"`).join(' or ')}`;
  if (!Object.hasOwn(value, 'about')) return value.kind === 'role' ? '"about" is required for a role: the words the task uses for it' : null;
  if (!isLine(value.about)) return '"about" must be one line of text';
  const about = value.about.trim();
  if (about.split(/\s+/).length > SUBJECT_ABOUT_WORDS || [...about].length > SUBJECT_ABOUT_CHARS) {
    return `"about" is a match key of at most ${SUBJECT_ABOUT_WORDS} words and ${SUBJECT_ABOUT_CHARS} characters, never a sentence`;
  }
  return null;
}

/** A subject `subjectFault` accepted, `about` trimmed and left out when absent. */
export function subjectOf(value) {
  return { kind: value.kind, ...(Object.hasOwn(value, 'about') ? { about: value.about.trim() } : {}) };
}

/**
 * Check a question set as a node wrote it, and fill what it left out. Returns
 * `{ok: true, set}` with every question normalised — `multi_select` false and
 * `allow_other` true unless said, `header` within a chip (`headersOf`), `default` the
 * recommended option (or options) — or `{ok: false, errors}`, each error naming
 * the question and the field, and `code` the refusal it has a code of its own
 * for (`QUESTION_SET_REFUSALS`) when one of them is such a fault. A key sent
 * under an alias (`REQUEST_ALIASES`) is read as the key it stands for.
 */
export function checkSet(input) {
  const errors = [];
  if (!isMap(input)) return { ok: false, errors: ['the question set must be a JSON object with a "questions" list'] };
  for (const key of Object.keys(input)) {
    if (!SET_KEYS.includes(key)) errors.push(`the key "${key}" is not one of ${SET_KEYS.join(', ')}${key === 'round' ? ': the engine sets a request\'s round itself, so a question set never carries it' : ''}`);
  }
  for (const key of ['ask', 'headline']) {
    if (Object.hasOwn(input, key) && !isLine(input[key])) errors.push(`"${key}" must be one line of text`);
  }
  if (Object.hasOwn(input, 'reopened') && !(Array.isArray(input.reopened) && input.reopened.every(isText))) {
    errors.push('"reopened" must be a list of question ids of this set');
  }
  if (!Array.isArray(input.questions) || input.questions.length === 0) {
    errors.push('"questions" must be a non-empty list: a node with nothing to ask writes no set');
    return { ok: false, errors };
  }
  const ids = new Set();
  let triageRefused = false;
  const questions = input.questions.map((sent, index) => {
    const where = isMap(sent) && isText(sent.id) ? `question "${sent.id}"` : `questions[${index}]`;
    if (!isMap(sent)) {
      errors.push(`${where} must be an object`);
      return null;
    }
    // The multi-choice flag is read under the question tool's own spelling too.
    const question = canonicalKeys(sent).value;
    for (const key of Object.keys(question)) {
      if (!QUESTION_KEYS.includes(key)) errors.push(`${where}: the key "${key}" is not one of ${QUESTION_KEYS.join(', ')}`);
    }
    if (!isLine(question.id)) errors.push(`${where}: "id" must be a one-line id`);
    else if (!QUESTION_ID.test(question.id)) errors.push(`${where}: "${question.id}" is not a usable question id: ${QUESTION_ID_RULE}, and this one has ${question.id.length}`);
    else if (ids.has(question.id)) errors.push(`${where}: the id is used twice; each question needs its own`);
    else ids.add(question.id);
    if (!isText(question.question)) errors.push(`${where}: "question" must be the question's text`);
    for (const key of ['header', 'why', 'details']) {
      if (Object.hasOwn(question, key) && !isText(question[key])) errors.push(`${where}: "${key}" must be text`);
    }
    for (const key of ['multi_select', 'allow_other']) {
      if (Object.hasOwn(question, key) && typeof question[key] !== 'boolean') errors.push(`${where}: "${key}" must be true or false`);
    }
    if (Object.hasOwn(question, 'triage')) {
      const fault = triageFault(question.triage);
      if (fault) {
        errors.push(`${where}: ${fault}`);
        triageRefused = true;
      }
    }
    if (Object.hasOwn(question, 'family') && !(typeof question.family === 'string' && FAMILY_NAME.test(question.family))) {
      errors.push(`${where}: "family" must be a family name: lowercase letters, digits and hyphens; whether the policy lists it for the question is checked at classing, where an unlisted name is noted, not refused`);
    }
    if (Object.hasOwn(question, 'reader')) {
      const reader = question.reader;
      const exact = isMap(reader) && Object.keys(reader).length === READER_KEYS.length && READER_KEYS.every(key => Object.hasOwn(reader, key));
      if (!exact) errors.push(`${where}: "reader" must be an object with exactly the keys "verdict" and "reason"`);
      else {
        if (!READER_VERDICTS.includes(reader.verdict)) errors.push(`${where}: "reader" "verdict" must be "agree" or "raise"`);
        if (!isLine(reader.reason)) errors.push(`${where}: "reader" "reason" must be one non-empty line`);
      }
    }
    if (Object.hasOwn(question, 'addressee') && !QUESTION_ADDRESSEES.includes(question.addressee)) {
      errors.push(`${where}: "addressee" must be ${QUESTION_ADDRESSEES.map(each => `"${each}"`).join(' or ')}; a question for the step's own person carries none`);
    }
    if (Object.hasOwn(question, 'subject')) {
      const fault = subjectFault(question.subject);
      if (fault) errors.push(`${where}: "subject" ${fault}`);
      else if (Object.hasOwn(question, 'addressee')) errors.push(`${where}: a question marked "addressee" carries no "subject": a technical choice is about no product scope or role`);
    }
    const multi = question.multi_select === true;
    const options = adoptMarks(checkOptions(question.options, where, errors));
    for (const option of options.filter(each => each.recommended && each.person_act)) {
      errors.push(`${where} option "${option.id}": it is marked "person_act", an act only a person can say they did, so it is never recommended; recommend an option the run can take, or none`);
    }
    const recommended = options.filter(option => option.recommended).map(option => option.id);
    if (!multi && recommended.length > 1) {
      errors.push(`${where}: ${recommended.length} options are recommended in a single choice; recommend one at most`);
    }
    let fallback;
    if (Object.hasOwn(question, 'default')) {
      fallback = question.default;
      const named = Array.isArray(fallback) ? fallback : [fallback];
      const known = new Set(options.map(option => option.id));
      if ((Array.isArray(fallback) && !multi) || !named.length || named.some(id => !known.has(id))) {
        errors.push(`${where}: "default" must name ${multi ? 'options' : 'one option'} of this question by id`);
      } else if (options.some(option => option.person_act && named.includes(option.id))) {
        errors.push(`${where}: "default" names an option marked "person_act", which only a person can take; default to an option the run can take`);
      }
    } else if (recommended.length) {
      fallback = multi ? recommended : recommended[0];
    }
    return {
      id: question.id,
      header: question.header,
      question: question.question,
      ...(isText(question.why) ? { why: question.why } : {}),
      multi_select: multi,
      allow_other: question.allow_other !== false,
      options,
      ...(fallback !== undefined ? { default: fallback } : {}),
      ...(Object.hasOwn(question, 'triage') ? { triage: question.triage } : {}),
      ...(Object.hasOwn(question, 'family') ? { family: question.family } : {}),
      ...(Object.hasOwn(question, 'reader') ? { reader: question.reader } : {}),
      ...(Object.hasOwn(question, 'addressee') ? { addressee: question.addressee } : {}),
      ...(Object.hasOwn(question, 'subject') ? { subject: subjectOf(question.subject) } : {}),
      ...(isText(question.details) ? { details: question.details } : {}),
      ...(Object.hasOwn(question, 'evidence') ? { evidence: question.evidence } : {}),
      ...(Object.hasOwn(question, 'cites') ? { cites: question.cites } : {}),
      ...(Object.hasOwn(question, 'sketches') ? { sketches: question.sketches } : {}),
      ...(Object.hasOwn(question, 'gallery') ? { gallery: question.gallery } : {}),
    };
  });
  if (errors.length) return triageRefused ? { ok: false, errors, code: QUESTION_SET_REFUSALS.triage } : { ok: false, errors };
  headersOf(questions).forEach((header, index) => { questions[index].header = header; });
  return { ok: true, set: { ask: input.ask ?? null, headline: input.headline ?? null, questions } };
}

function checkOptions(options, where, errors) {
  if (!Array.isArray(options) || options.length < OPTIONS_MIN) {
    errors.push(`${where}: "options" must list at least ${OPTIONS_MIN} options`);
    return [];
  }
  const ids = new Set();
  return options.map((option, index) => {
    const at = `${where} option ${isMap(option) && isText(option.id) ? `"${option.id}"` : index + 1}`;
    if (!isMap(option)) {
      errors.push(`${at} must be an object`);
      return { id: null, label: null };
    }
    for (const key of Object.keys(option)) {
      if (!OPTION_KEYS.includes(key)) errors.push(`${at}: the key "${key}" is not one of ${OPTION_KEYS.join(', ')}`);
    }
    if (!isLine(option.id)) errors.push(`${at}: "id" must be a one-line id`);
    else if (option.id === OTHER_ID) errors.push(`${at}: the id "${OTHER_ID}" is reserved for an answer in the operator's own words; name the option otherwise`);
    else if (ids.has(option.id)) errors.push(`${at}: the id is used twice in this question`);
    else ids.add(option.id);
    if (!isLine(option.label)) errors.push(`${at}: "label" must be one line of text`);
    else if (!isText(unrecommended(option.label))) errors.push(`${at}: "label" must name the option, not only say it is recommended`);
    if (Object.hasOwn(option, 'description') && !isText(option.description)) errors.push(`${at}: "description" must be text`);
    if (Object.hasOwn(option, 'recommended') && typeof option.recommended !== 'boolean') errors.push(`${at}: "recommended" must be true or false`);
    if (Object.hasOwn(option, 'person_act') && typeof option.person_act !== 'boolean') errors.push(`${at}: "person_act" must be true or false`);
    const label = isLine(option.label) ? unrecommended(option.label) : option.label;
    return {
      id: option.id,
      label,
      ...(isText(option.description) ? { description: option.description } : {}),
      ...(option.recommended === true ? { recommended: true } : {}),
      ...(option.person_act === true ? { person_act: true } : {}),
      ...(label !== option.label && option.recommended === undefined ? { marked: true } : {}),
      ...(isText(option.description) && DESCRIBED.test(option.description) && option.recommended === undefined ? { described: true } : {}),
    };
  });
}

/** A description that opens by saying its option is the recommended one: "Recommended: …". */
const DESCRIBED = /^\s*\(?recommended\)?\s*[:.—–-]\s*/i;

/**
 * A question's options with the "(Recommended)" a writer typed into a label
 * read as the flag: every renderer adds the mark itself from `recommended`, so
 * the label keeps none and the mark is shown once. A typed mark counts only
 * when no option of the question carries the flag, which then says which
 * option is meant; the flag set to false is never overridden.
 *
 * With neither a flag nor a typed mark, a description that opens with
 * "Recommended:" is read the same way: a writer who put the recommendation in
 * the description alone left the label unmarked on a picker that shows labels
 * only.
 *
 * What comes out leaves a second reader nothing to read again: once a question
 * has a recommendation, every option says `recommended` true or false, and no
 * description keeps a "Recommended:" opening — only its reason stays, since
 * every renderer says which option is recommended from the flag.
 */
function adoptMarks(options) {
  const flagged = options.some(option => option.recommended);
  const typed = !flagged && options.some(option => option.marked);
  const adopted = options.map(({ marked, described, ...option }) => {
    if (flagged) return option;
    if (typed) return marked ? { ...option, recommended: true } : option;
    return described ? { ...option, recommended: true } : option;
  });
  const settled = adopted.some(option => option.recommended);
  return adopted.map(({ id, label, description, recommended, ...rest }) => {
    const reason = isText(description) ? description.replace(DESCRIBED, '') : '';
    const kept = reason === description ? reason : reason.charAt(0).toUpperCase() + reason.slice(1);
    return {
      id,
      label,
      ...(kept ? { description: kept } : {}),
      ...(settled ? { recommended: recommended === true } : {}),
      ...rest,
    };
  });
}

/**
 * The opening words two options of one question should not share. An operator
 * scans a list by its openings, so two labels that open alike and differ only
 * at their ends read as one option. A shared verb whose next word differs
 * ("Continue to planning", "Continue to the audit") is fine, which is why the
 * opening is three words and not two.
 */
const OPENING_WORDS = 3;

/** A label's words for comparing openings: lower case, punctuation dropped. */
const wordsOf = label => String(label).toLowerCase().replace(/[^\p{L}\p{N}'\s]+/gu, ' ').split(/\s+/).filter(Boolean);

/**
 * The options of each question whose labels open with the same words, as
 * `option-openings-shared` warning messages, one per group. Wording is
 * guidance: the set is asked as written and nothing is refused. Labels only —
 * descriptions often open in parallel on purpose — and a label shorter than
 * the opening is never compared. Takes questions `checkSet` accepted, whose
 * labels no longer carry a typed "(Recommended)".
 */
export function sharedOpenings(questions) {
  const warnings = [];
  for (const question of questions ?? []) {
    const groups = new Map();
    for (const option of question.options ?? []) {
      const words = wordsOf(option.label);
      if (words.length < OPENING_WORDS) continue;
      const opening = words.slice(0, OPENING_WORDS).join(' ');
      groups.set(opening, [...(groups.get(opening) ?? []), option.label]);
    }
    for (const [opening, labels] of groups) {
      if (labels.length < 2) continue;
      warnings.push(`option-openings-shared:${question.id}:${labels.map(label => JSON.stringify(label)).join(' and ')} open with "${opening}"; lead each option with what sets it apart`);
    }
  }
  return warnings;
}

/**
 * The questions with each `addressee` the set may keep, and one message per
 * mark it may not. A step that marks a question for the technical person moves
 * it away from the step's own person, so its own word is not enough where the
 * mark routes: there (`routes`, a set a driver carries) it is kept only with
 * the second reader's `agree`. Asked in session the mark routes nothing, one
 * person answering either way, so it is kept without a verdict. A `raise` drops
 * it everywhere: the reader found an option that changes what the product does
 * or who may do it. A question that loses its mark is asked as written, of the
 * step's person; nothing is refused. Takes questions `checkSet` accepted.
 */
export function addressed(questions, { routes }) {
  const warnings = [];
  const kept = questions.map(question => {
    if (!Object.hasOwn(question, 'addressee')) return question;
    const verdict = isMap(question.reader) ? question.reader.verdict : undefined;
    const cause = verdict === 'raise' ? `the reader raised it: ${oneLine(question.reader.reason)}`
      : routes && verdict !== 'agree' ? 'it carries no reader verdict, and a question is sent to the technical person only with the reader\'s agreement'
        : null;
    if (cause === null) return question;
    warnings.push(`question-addressee-dropped:${question.id}:${question.addressee}:${cause}; it is asked of the step's person`);
    const { addressee: _addressee, ...rest } = question;
    return rest;
  });
  return { questions: kept, warnings };
}

/**
 * The headers of a set's questions, no two alike (`distinctHeaders`). A cut
 * name may lose its meaning ("Held, no" of "Held, no claim yet"), and nothing
 * here can tell when it did, so a name that fits whole comes before any cut
 * one: the header as sent when it fits, else the id's own words when they do,
 * else the header's leading whole words, else the id's, else the later words
 * of either (`wordsHeader`), else "Question N".
 */
function headersOf(questions) {
  const names = idNames(questions.map(question => question.id));
  const fits = text => text !== '' && [...text].length <= HEADER_MAX;
  const sources = questions.map(({ header }, index) => {
    const sent = isText(header) ? header.replace(/\s+/g, ' ').trim() : '';
    if (fits(sent)) return sent;
    if (fits(names[index])) return names[index];
    return [sent, names[index]].find(text => fittedHeader(text, '') !== '') ?? (wordsHeader(sent, '') === '' ? names[index] : sent);
  });
  return distinctHeaders(sources, index => `Question ${index + 1}`);
}

/**
 * Each id as words, without the words every id of the set opens with: of
 * `quiet-hours-start` and `quiet-hours-end`, "Start" and "End". An id those
 * words are the whole of keeps them, and so does the only id of a set.
 */
function idNames(ids) {
  const words = ids.map(id => id.split('-').filter(Boolean));
  let shared = 0;
  while (words.length > 1 && words.every(each => each.length > shared && each[shared] === words[0][shared])) shared += 1;
  return words.map(each => humanize((each.length > shared ? each.slice(shared) : each).join('-')));
}

/**
 * `text` as a header within a chip, of whole words (`wordsHeader`), never cut
 * with an ellipsis; `fallback` when no word fits.
 */
export function clipHeader(text, fallback = QUESTION_HEADER) {
  return wordsHeader(text, fallback);
}

/** The header of a question whose words have none that fits a chip, when no number is at hand. */
const QUESTION_HEADER = 'Question';

/**
 * The checkpoint a question set is carried in: the same envelope a gate's has —
 * version, kind, node, header, ask, headline, progress, run — with the
 * questions in place of a gate's options. `title` names the asking node, for
 * the ask where the node gave none. The headline never holds it: a title may
 * be a command or a name, and no sentence around it reads right for both.
 */
export function questionCheckpoint({ set, node, title, header, progress, run, asked = {} }) {
  const count = set.questions.length;
  return {
    version: CHECKPOINT_VERSION,
    kind: CHECKPOINT_KIND.question,
    node,
    header,
    ask: set.ask ?? `${title}: ${count} ${count === 1 ? 'question' : 'questions'} to answer`,
    headline: set.headline ?? `This step goes on once ${count === 1 ? 'the question is' : `all ${count} questions are`} answered.`,
    progress,
    // `person_act`, a proposed `family` and a reader's `reader` have done their
    // work once the set is checked and classed: the checkpoint a reader renders
    // carries the questions and their options as it always has, and an
    // `addressee` the set kept (`addressed`).
    questions: set.questions.map(({ family: _family, reader: _reader, ...question }) => ({
      ...question,
      options: question.options.map(({ person_act: _act, ...option }) => option),
    })),
    ...asked,
    run,
    truncated: false,
  };
}

/**
 * A question set as a labels-only question tool's own arguments: the ask as
 * the message, and a form with one property per question, keyed by its id and
 * titled by its header. The tool shows labels only, so everything an option's
 * description says rides in the property's description — the question, why it
 * is asked, a line per option with what choosing it does, and the
 * recommendation — and the recommended option's title reads `(Recommended)`.
 * A single choice is a string whose choices are the options, each its id as
 * the value and its label as the title; a multi-select is an array of them;
 * only the questions `filled` names open with their default filled in, and the
 * others open empty, a single choice on an entry that decides nothing
 * (`openChoices`), so that one key press never accepts a product decision
 * (`filledIds`). Built here so the session passes it as it
 * stands: a form composed by hand dropped the labels and the descriptions and
 * left the user choosing between bare ids. Plain text throughout, because the
 * tool shows markdown as typed.
 */
export function setForm(checkpoint, filled = new Set()) {
  const properties = {};
  for (const question of checkpoint.questions) {
    const choices = question.options.map(option => ({
      const: option.id,
      title: unmarked(markedLabel(option.label, option.recommended)),
    }));
    const lines = [unmarked(question.question)];
    if (question.why) lines.push(unmarked(question.why));
    if (question.addressee === 'technical') lines.push(TECHNICAL_NOTE);
    for (const option of question.options.filter(each => each.description)) lines.push(unmarked(`${option.label}: ${option.description}`));
    const recommended = question.options.filter(option => option.recommended).map(option => option.label);
    if (recommended.length) lines.push(unmarked(`Recommended: ${recommended.join(LABEL_JOIN)}.`));
    const fallback = question.default === undefined || !filled.has(question.id) ? {} : { default: question.default };
    properties[question.id] = question.multi_select
      ? { type: 'array', title: question.header, description: lines.join('\n'), items: { anyOf: choices }, ...fallback }
      : { type: 'string', title: question.header, description: lines.join('\n'), oneOf: Object.hasOwn(fallback, 'default') ? choices : openChoices(choices), ...fallback };
  }
  return {
    message: unmarked([checkpoint.headline, checkpoint.ask].filter(Boolean).join('\n')),
    requestedSchema: { type: 'object', properties, required: checkpoint.questions.map(question => question.id) },
  };
}

/**
 * How many questions a set is in one Codex call: a multi-select one per
 * option, since Codex's tool has no multi-select and `codexSetForm` splits it,
 * any other one each.
 */
export function codexQuestionCount(questions) {
  return questions.reduce((count, question) => count + (question.multi_select ? question.options.length : 1), 0);
}

/**
 * The id of a split multi-select's `n`th item question: `<question id>-<n>`,
 * the question id cut so the whole keeps the question id rule (41 characters
 * at most), and unique among `used`, which it joins.
 */
export function codexItemId(base, n, used = new Set()) {
  const longest = 41;
  for (let extra = 0; ; extra += 1) {
    const suffix = extra === 0 ? `-${n}` : `-${extra}-${n}`;
    const id = `${base.slice(0, longest - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
}

/**
 * A question set as Codex's question tool takes it, `{call, labels}`: one
 * question an entry, keyed by its id, its header cut to Codex's, its question,
 * why it is asked and the technical note in its text, and its options with
 * their descriptions, the recommended one first and marked — past three, the
 * rest named in the question. Codex's tool has no multi-select, so each option
 * of one becomes a yes-or-no question of its own (`codexItemId`), "Yes"
 * marked where the option is recommended, its label map taking "Yes" to the
 * original question and the option, and "No" to the question and no option:
 * the outcome hook folds the yes answers back into the original question. The
 * node pages the set (`codexQuestionCount`). Plain text throughout.
 */
export function codexSetForm(checkpoint) {
  const questions = [];
  const labels = {};
  const used = new Set(checkpoint.questions.filter(question => !question.multi_select).map(question => question.id));
  for (const question of checkpoint.questions) {
    const lines = [unmarked(question.question)];
    if (question.why) lines.push(unmarked(question.why));
    if (question.addressee === 'technical') lines.push(TECHNICAL_NOTE);
    if (!question.multi_select) {
      const asked = codexQuestion({
        id: question.id,
        header: question.header,
        question: lines.join('\n'),
        options: question.options.map(option => ({ id: option.id, label: unmarked(unrecommended(option.label)), description: unmarked(option.description ?? ''), recommended: option.recommended === true })),
      });
      questions.push(asked.question);
      labels[question.id] = asked.labels;
      continue;
    }
    question.options.forEach((option, index) => {
      const id = codexItemId(question.id, index + 1, used);
      const item = unmarked(`${unrecommended(option.label)}${option.description ? `: ${option.description}` : ''}`);
      questions.push({
        id,
        header: clipHeader(question.header),
        question: [...lines, item].join('\n'),
        options: [
          { label: markedLabel('Yes', option.recommended === true), description: `Takes ${unmarked(unrecommended(option.label))}.` },
          { label: 'No', description: 'Leaves it out.' },
        ],
      });
      labels[id] = { Yes: { question: question.id, option: option.id }, No: { question: question.id, option: null } };
    });
  }
  return { call: { questions }, labels };
}

/**
 * A question set as the Antigravity CLI's question tool takes it, `{call,
 * labels}`: one question an entry, in order, with no limit on their number —
 * its question, why it is asked and the technical note in its text, then a
 * line an option with its description — and its options as plain labels, the
 * recommended first and marked. A multi-select is asked as one, natively.
 * The label map is keyed by place (`A1`, `A2`, …), each entry naming the
 * question's id. Plain text throughout.
 */
export function agySetForm(checkpoint) {
  const questions = [];
  const labels = {};
  checkpoint.questions.forEach((question, index) => {
    const lines = [];
    if (question.why) lines.push(unmarked(question.why));
    if (question.addressee === 'technical') lines.push(TECHNICAL_NOTE);
    const asked = agyQuestion({
      id: question.id,
      question: unmarked(question.question),
      lines,
      multi: question.multi_select === true,
      options: question.options.map(option => ({ id: option.id, label: unmarked(unrecommended(option.label)), description: unmarked(option.description ?? ''), recommended: option.recommended === true })),
    });
    questions.push(asked.question);
    labels[`A${index + 1}`] = asked.labels;
  });
  return { call: { questions }, labels };
}

/**
 * A question set as opencode's question tool takes it, `{call, labels}`: one
 * question an entry, in the set's order, its header cut to the engine's, its
 * question, why it is asked and the technical note in its text, and every
 * option with its description, the recommended one first and marked. A
 * multi-select is one question with `multiple` set, never split. The label
 * map is an array in the same order, `[{id, labels}]`, each label without its
 * mark mapped to the option's id, since the call carries no question id and
 * the answer is read by position. Plain text throughout.
 */
export function opencodeSetForm(checkpoint) {
  const questions = [];
  const labels = [];
  for (const question of checkpoint.questions) {
    const lines = [unmarked(question.question)];
    if (question.why) lines.push(unmarked(question.why));
    if (question.addressee === 'technical') lines.push(TECHNICAL_NOTE);
    const asked = opencodeQuestion({
      header: question.header,
      question: lines.join('\n'),
      options: question.options.map(option => ({ id: option.id, label: unmarked(unrecommended(option.label)), description: unmarked(option.description ?? ''), recommended: option.recommended === true })),
      multiple: question.multi_select === true,
    });
    questions.push(asked.question);
    labels.push({ id: question.id, labels: asked.labels });
  }
  return { call: { questions }, labels };
}

/**
 * A question's options as the request carries them: each one continues the
 * run, and `recommended` is carried as the checked set says it, false included,
 * so a reader of the request finds the recommendation stated, never to derive.
 */
function requestOptions(question) {
  return question.options.map(option => ({
    id: option.id,
    label: option.label,
    effect: 'continue',
    ...(option.description ? { description: option.description } : {}),
    ...(typeof option.recommended === 'boolean' ? { recommended: option.recommended } : {}),
  }));
}

/**
 * The request a driver suspends on for a question set. The top-level question
 * and options repeat the first question, so a reader that knows one question
 * per request still answers it; `questions` carries the whole set, each entry
 * the four keys a request question has and, when it names any, the evidence
 * its recommendation rests on, the places it cites and the sketches of its
 * options with their gallery; and `context.checkpoint` carries the
 * set with its context — header, why, default — for a reader that renders it.
 * A question for somebody other than the step's person says so in `addressee`,
 * and what a question is about in `subject`, on the request's entry and the
 * checkpoint's alike, for a driver to route by.
 * Each question the request carries is one flow-safe line (`flowLine`); the
 * checkpoint keeps the node's own text. `rework` (`REQUEST_REWORK`), when the
 * caller passes one, offers one change to the whole set and follows `round`;
 * a gate request never carries it. After a change to the set, the request
 * carries what was asked, `asked` and `asked_more`, as its checkpoint does.
 */
export function questionRequest(checkpoint, round = 1, rework = null) {
  const [first] = checkpoint.questions;
  return {
    node: checkpoint.node,
    kind: CHECKPOINT_KIND.question,
    question: askedWords(first),
    context: { summary: summaryOf(checkpoint), artifacts: [], checkpoint },
    options: requestOptions(first),
    multi_select: first.multi_select,
    ...evidenceKey(first.evidence),
    ...citesKey(first.cites),
    questions: checkpoint.questions.map(question => ({
      id: question.id,
      question: askedWords(question),
      options: requestOptions(question),
      multi_select: question.multi_select,
      ...evidenceKey(question.evidence),
      ...citesKey(question.cites),
      ...sketchKeys(question),
      ...(question.earlier ? { earlier: question.earlier } : {}),
      ...(question.addressee ? { addressee: question.addressee } : {}),
      ...(isMap(question.subject) ? { subject: question.subject } : {}),
    })),
    round,
    ...(rework ? { rework } : {}),
    ...(checkpoint.asked?.length ? { asked: checkpoint.asked, ...(checkpoint.asked_more ? { asked_more: checkpoint.asked_more } : {}) } : {}),
  };
}

/** A question as a request shows it: its words, and for one asked again the answer taken back; the checkpoint keeps the words alone, which the answer is recorded under. */
const askedWords = question => flowLine(question.earlier ? `${question.question} ${earlierLine(question.earlier)}` : question.question);

/**
 * How many question requests of this node attempt have been answered: the
 * highest `round` among the operator and host answers folded into `decisions` for
 * `attempt` (one with no `attempt` is the first attempt's: the state writer
 * stamps an answer given past it), an answer that carries no round counting as
 * the first round. Zero
 * when none was answered. The highest, not a count, so a follow-up answering
 * an id again still counts its round.
 */
export function roundsAsked(decisions, attempt = 1) {
  if (!Array.isArray(decisions)) return 0;
  let rounds = 0;
  for (const item of decisions) {
    if (!isMap(item) || typeof item.question_id !== 'string' || (decisionOf(item)?.by !== 'operator' && !isHostAnswer(item))) continue;
    if ((attemptNumber(item) ?? 1) !== attempt) continue;
    const round = Number(item.round);
    rounds = Math.max(rounds, Number.isInteger(round) && round > 0 ? round : 1);
  }
  return rounds;
}

/** The one-line summary an older reader takes: the ask, then each question and its recommendation. */
function summaryOf(checkpoint) {
  const parts = checkpoint.questions.map((question, index) => {
    const recommended = question.options.filter(option => option.recommended).map(option => option.label);
    const tail = recommended.length ? ` Recommended: ${recommended.join(LABEL_JOIN)}.` : '';
    return `${index + 1}. ${oneLine(question.question)}${tail}`;
  });
  return [oneLine(checkpoint.ask), ...parts].join(' · ');
}

/**
 * The question set a request file carries, read back for the fold: the
 * checkpoint's questions when it has them, which say `allow_other`, else the
 * request's own `questions`. Null when the request holds no set.
 */
export function requestQuestions(request) {
  if (!isMap(request) || request.kind !== 'question') return null;
  const checkpoint = isMap(request.context) && isMap(request.context.checkpoint) ? request.context.checkpoint : null;
  const questions = Array.isArray(checkpoint?.questions) ? checkpoint.questions : request.questions;
  return Array.isArray(questions) && questions.length && questions.every(isMap) ? questions : null;
}

/**
 * The option a change's answer line carries: beside a `rework` note, an
 * answer block's `option` is absent or this word, and is never read as the
 * first question's answer.
 */
export const REWORK_OPTION = 'rework';

/** The question a change record carries when the set's checkpoint has no `ask`. */
export const REWORK_QUESTION = 'What should change in this set?';

/** Does an answer block ask for a change to the whole set: does it carry `rework`, null read as absent? */
export function asksForChange(answer) {
  return isMap(answer) && answer.rework !== undefined && answer.rework !== null;
}

/**
 * An answer block — `{option, answers, rework, answered_by, at, via}`, as the
 * answer file holds it — as one operator decision per question: what was
 * chosen in the operator's words, the question it answered, what was
 * recommended and whether it was taken, with the block's provenance
 * (`PROVENANCE_KEYS`) on each, and the question's `addressee` and `subject`
 * when it had them.
 * The first question falls back to `option` when `answers` does not name it.
 *
 * A block carrying `rework: {note}` (`QUESTION_ANSWER_REWORK`) asks for a
 * change to the whole set: `answers` may then name only some questions, or
 * none, and the rest stay unanswered; `option` is absent or `REWORK_OPTION`,
 * never an answer. The change is folded last, as one decision of its own — a
 * change record: `by: operator`, `rework: true`, `question_id`
 * `<node>-rework`, the note as its answer, the set's `ask` (or
 * `REWORK_QUESTION`) as its question, its `round` and `attempt` always
 * stamped, and the same provenance as the answers beside it. The third
 * argument names the `node`, the checkpoint's `ask`, the request's `round` and the node's
 * `attempt`. Returns `{ok: true, decisions}` or `{ok: false, errors}`.
 */
export function foldAnswer(questions, answer, { node = null, ask = null, round = 1, attempt = 1 } = {}) {
  if (!isMap(answer)) return { ok: false, errors: ['the answer must be the answer file\'s answer block, an object'] };
  const answers = isMap(answer.answers) ? answer.answers : {};
  if (Object.hasOwn(answer, 'answers') && !isMap(answer.answers)) return { ok: false, errors: ['"answers" must map each question id to its answer'] };
  const errors = [];
  const change = asksForChange(answer) ? reworkNote(answer.rework) : null;
  if (asksForChange(answer)) {
    if (change === null) errors.push(`"rework" must be ${REWORK_SHAPE}, a change to the whole set in the operator's words`);
    if (answer.option !== undefined && answer.option !== null && answer.option !== REWORK_OPTION) {
      errors.push(`beside a change, "option" is absent or "${REWORK_OPTION}": an answer picked beside a change goes in "answers"`);
    }
  }
  const known = new Set(questions.map(question => question.id));
  for (const id of Object.keys(answers)) {
    if (!known.has(id)) errors.push(`"answers" names "${id}", which is not a question of this request`);
  }
  const who = {};
  for (const key of ['answered_by', 'at', 'via']) if (isText(answer[key])) who[key] = answer[key];
  // The answer's provenance rides on every decision it becomes; a `grants` an
  // older driver's answer may still carry is dropped.
  Object.assign(who, provenanceOf(answer));
  const decisions = questions.map((question, index) => {
    const where = `question "${question.id}"`;
    let given = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;
    // Beside a change a question may stay unanswered, and `option` answers none.
    if (asksForChange(answer)) {
      if (given === undefined) return null;
    } else if (given === undefined && index === 0 && isText(answer.option)) given = answer.option;
    if (given === undefined) {
      errors.push(`${where} has no answer`);
      return null;
    }
    const options = Array.isArray(question.options) ? question.options.filter(isMap) : [];
    const byId = new Map(options.map(option => [option.id, option]));
    const recommended = options.filter(option => option.recommended === true);
    const multi = question.multi_select === true;
    let text;
    let chosen = null;
    if (isMap(given)) {
      if (Object.keys(given).length !== 1 || !isText(given.other)) {
        errors.push(`${where}: an answer in the operator's own words is {"other": "<text>"}`);
        return null;
      }
      if (question.allow_other === false) {
        errors.push(`${where} does not take an answer in the operator's own words`);
        return null;
      }
      text = given.other.trim();
    } else {
      const ids = Array.isArray(given) ? given : [given];
      if (Array.isArray(given) && !multi) {
        errors.push(`${where} is a single choice and was answered with a list`);
        return null;
      }
      if (!ids.length || ids.some(id => typeof id !== 'string' || !byId.has(id)) || new Set(ids).size !== ids.length) {
        errors.push(`${where} was answered with ${JSON.stringify(given)}; its options are ${[...byId.keys()].join(', ')}`);
        return null;
      }
      chosen = ids;
      text = ids.map(id => byId.get(id).label).join(LABEL_JOIN);
    }
    const asRecommended = recommended.length === 0 ? null
      : chosen !== null && chosen.length === recommended.length && recommended.every(option => chosen.includes(option.id));
    return {
      decision: text,
      by: 'operator',
      question_id: question.id,
      question: question.question,
      answer: text,
      ...(chosen !== null ? { chosen } : {}),
      recommended: recommended.length ? recommended.map(option => option.label).join(LABEL_JOIN) : null,
      as_recommended: asRecommended,
      ...(typeof question.addressee === 'string' ? { addressee: question.addressee } : {}),
      ...(isMap(question.subject) ? { subject: question.subject } : {}),
      ...who,
    };
  });
  if (errors.length) return { ok: false, errors };
  const picked = decisions.filter(item => item !== null);
  if (change === null) return { ok: true, decisions: picked };
  return {
    ok: true,
    decisions: [...picked, {
      decision: `Asked for a change: ${change}`,
      by: 'operator',
      rework: true,
      question_id: `${node}-rework`,
      question: isText(ask) ? ask : REWORK_QUESTION,
      answer: change,
      recommended: null,
      as_recommended: null,
      round,
      attempt,
      ...who,
    }],
  };
}

/** How the change an answer block carries is spelled, from its declared keys. */
const REWORK_SHAPE = `{${Object.keys(QUESTION_ANSWER_REWORK).map(key => `"${key}": "<text>"`).join(', ')}}`;

/**
 * The note of a change as an answer block carries it, trimmed, or null when
 * the block's `rework` is not exactly the declared shape
 * (`QUESTION_ANSWER_REWORK`): an object holding every declared key, no other,
 * each non-empty text.
 */
function reworkNote(rework) {
  if (!isMap(rework)) return null;
  const declared = Object.keys(QUESTION_ANSWER_REWORK);
  if (Object.keys(rework).some(key => !declared.includes(key))) return null;
  if (declared.some(key => !isText(rework[key]))) return null;
  return rework.note.trim();
}
