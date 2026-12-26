/**
 * PostToolUse and PostToolUseFailure (ask_user): record who answered the question.
 *
 * Under autopilot the question tool does not ask anyone: it answers "The user
 * is not available to respond ..." and the session then picks an option on its
 * own. The workflow engine must not record that pick as a person's answer. After
 * each question this hook reads the tool's result and leaves one note in the
 * run's directory, `.ask.result.json`, saying who answered the last question:
 *   - `person`: the result text opens with `User responded:` (or the older
 *     `User selected:`) and something follows it, with the parsed `answers`
 *     when they can be told apart and `typed`, the properties the person
 *     answered in their own words; a property left empty is no answer, and is
 *     listed under `empty` alone;
 *   - `host`: the tool found nobody there to answer;
 *   - `none`: anything else — an empty answer, skipped, cancelled, accepted
 *     with no values, a failed call, a text it does not know.
 * The engine's state writer reads the note; this hook only writes it. A
 * payload whose call carries no question form (`questionShaped`) writes
 * nothing: Copilot starts this hook after any tool's failed call, and a failed
 * patch right after a person's answer must leave that answer's note as it is.
 *
 * It looks for runs under the project root — the nearest folder at or above
 * the session's working directory that holds `.maister/tasks` — and ties the
 * call to a run in this order:
 *   - a run whose `.ask.used.json` or `.ask.json` asks the same questions with
 *     the same option ids, at any age (of several, the state written last);
 *   - otherwise the run that is fresh (state or `display/next.json` within
 *     FRESH_MS) and active (a checkpoint or question set waiting, or a node
 *     running);
 *   - whenever the first rule found no run, every active run whose note still
 *     says `person` as well, so an unused `person` note never outlives a
 *     question this hook saw;
 *   - otherwise nothing is written.
 * Every tied result replaces the earlier note, written to a temporary file and
 * renamed into place. Set-aside copies of a run are never tied.
 *
 * On Codex (`request_user_input`, HOOK_SHAPE codex) the result is a JSON
 * string of the labels the person chose, which `codexNote` maps back to option
 * ids through the label map the engine wrote beside the record
 * (`.ask.labels.json`), which this hook only reads, after the hand-over has
 * used the record up as before it; the note it writes has the same shape. A
 * call is tied to its record by its question ids and labels, and the main
 * session is the payload with no `agent_id`. Only a result holding an
 * `answers` object is an answer: any other result, such as
 * `{"accepted":true}`, or a refusal's text, writes no note (Codex fires no
 * PostToolUse for a refused call). A later page of a split multi-select —
 * every question an item of one split question whose id the current
 * `person` note holds, the record's own rule — folds into that note: its yes
 * answers are added to the original question's, a page answered all No
 * leaves the note as it is, and a page nobody answered or answered with None
 * of the above and no note sets it to `host` or `none`.
 *
 * On the Antigravity CLI (`ask_question`, HOOK_SHAPE agy) the payload is
 * camelCase, the call is an `ask_question` call's `toolCall.args` (any other
 * call is let through) and the result a text of `A<n>: <label>` lines, which
 * `agyNote` maps back to option ids through the label map the engine wrote
 * beside the record (`.ask.labels.json`, keys `A1`, `A2`, … in call order). A
 * call is tied to its record as the hand-over ties it (`agySignature`). A
 * non-empty `error` writes a `none` note. A payload with no `result`, or one
 * that is not a text, writes no note and prints one warning on stderr, so the
 * answer stands on the session's word. The main session is the payload whose
 * `conversationId` and `rootConversationId` are not both set and different,
 * and the project is found from the payload's `cwd`, then its
 * `workspacePaths`, skipping any inside the plugin folder. It never writes
 * `host`: a headless call's empty answer is nobody's. It answers `{}`.
 *
 * On opencode (HOOK_SHAPE opencode) the plugin module starts this hook after a
 * `question` call with the payload the Codex branch reads: `session_id`,
 * `cwd`, `tool_name` (`question`), `tool_input` (the call), and `agent_id` for
 * a subagent only, so the main session is the payload with no `agent_id`;
 * after an answer it adds `tool_response` (`{answers: [[label, …], …]}`, one
 * label list per question, in call order), or `error` (the message) when the
 * call failed. `opencodeNote` reads each list by position through the label
 * map beside the record (`.ask.labels.json`, an array in call order,
 * `[{id, labels: {<label>: <option id>}}]`), which this hook only reads, and
 * writes a note of the same shape: a label the map holds is its option id, a
 * label it lacks is the person's own words, listed in `typed`. A failed call
 * (a dismissed form) and an answer whose every list is empty or `Unanswered`
 * write `none`. A call is tied to its record by each question's header and
 * labels, in order, and is read through the map only when it is the question
 * the map was written with: `.ask.json` while it waits, else `.ask.used.json`;
 * any other call writes `none`. opencode asks a multi-select whole, so nothing
 * folds.
 *
 * It acts for the main session only, prints nothing (`{}` on the Antigravity
 * CLI), never blocks and fails open: input it cannot read, no run, or any
 * error, and it writes nothing. Registered for the Copilot variant
 * (`platforms/copilot-cli/hooks.json`), the Codex variant
 * (`platforms/codex/hooks.json`) and the Antigravity CLI variant
 * (`platforms/agy/hooks.json`); on opencode the build's plugin module starts it.
 *
 * Registered in the exec form, zero dependencies, Node >= 20; on Codex, in
 * the shell form that starts Node on it.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK_SHAPE = 'opencode';

/** How long a run's state or checkpoint stays the question being asked. */
const FRESH_MS = 10 * 60 * 1000;
const RECORD = '.ask.json';
const USED = '.ask.used.json';
const NOTE = '.ask.result.json';
const LABELS = '.ask.labels.json';
const STATE = 'orchestrator-state.yml';
const SET_ASIDE = /\.(moved|failed)-\d+$/;

/** The tool's arguments, as either host spells them. */
function argumentsOf(input) {
  const args = input?.tool_input ?? input?.toolArgs;
  if (typeof args === 'string') return JSON.parse(args);
  return args;
}

/**
 * Is this payload a question tool's? Its call is an object holding a `message`
 * or a `requestedSchema`, which every question call carries and no other tool's
 * call does (a patch, a command, a search). Judged by shape, never by the tool's
 * name.
 */
function questionShaped(input, call) {
  if (input?.tool_input === undefined && input?.toolArgs === undefined) return true;
  return call !== null && typeof call === 'object' && !Array.isArray(call)
    && (typeof call.message === 'string' || (call.requestedSchema !== null && typeof call.requestedSchema === 'object'));
}

/** The options a property offers, as ids. */
function optionsOf(field) {
  return [
    ...(field?.oneOf || []).map(option => option?.const),
    ...(field?.enum || []),
    ...(field?.items?.enum || []),
    ...(field?.items?.anyOf || []).map(option => option?.const),
  ].filter(id => id !== undefined).map(String);
}

/** The ids that make a call the same question: each property's id and its option ids, the empty "No answer yet" left out, which a session retyping the call may drop. */
function signature(call) {
  const properties = call?.requestedSchema?.properties;
  if (!properties || typeof properties !== 'object') return null;
  const ids = Object.keys(properties).sort().map(key => {
    const field = properties[key] || {};
    const options = [
      ...(field.oneOf || []).map(option => option?.const),
      ...(field.enum || []),
      ...(field.items?.enum || []),
      ...(field.items?.anyOf || []).map(option => option?.const),
    ].map(String).filter(id => id !== '').sort();
    return [key, options];
  });
  return JSON.stringify(ids);
}

/** The result's text and type, as either host spells them. */
function resultOf(input) {
  const result = input?.tool_result ?? input?.toolResult;
  const text = typeof result === 'string' ? result
    : result?.text_result_for_llm ?? result?.textResultForLlm;
  const type = result?.result_type ?? result?.resultType;
  return { text: typeof text === 'string' ? text : '', type: typeof type === 'string' ? type : null };
}

/** The person's value(s) from the text after the prefix: a string, a key → value map, or undefined. */
function answersOf(rest, keys) {
  if (keys.length === 0) return undefined;
  if (keys.length === 1) return rest;
  const map = {};
  let current = null;
  for (const part of rest.split(', ')) {
    const key = keys.find(name => part.startsWith(`${name}=`));
    if (key !== undefined) {
      current = key;
      map[key] = part.slice(key.length + 1);
    } else if (current !== null) {
      map[current] += `, ${part}`;
    } else {
      return undefined;
    }
  }
  return map;
}

/** The properties whose value is not among the options the call offered for them. */
function typedOf(answers, properties) {
  const typed = [];
  for (const [key, field] of Object.entries(properties)) {
    const options = optionsOf(field);
    if (options.length === 0) continue;
    const value = typeof answers === 'string' ? answers : answers?.[key];
    if (typeof value !== 'string') continue;
    const offered = options.includes(value) || (value !== '' && value.split(', ').every(piece => options.includes(piece)));
    if (!offered) typed.push(key);
  }
  return typed;
}

/** The note for this result. */
function noteOf(input, call) {
  const properties = call?.requestedSchema?.properties;
  const keys = properties && typeof properties === 'object' ? Object.keys(properties) : [];
  const note = { outcome: 'none', at: new Date().toISOString(), questions: keys };
  const { text, type } = resultOf(input);
  if (input?.hook_event_name === 'PostToolUseFailure' || (type !== null && type !== 'success') || input?.error) return note;
  if (/\bnot available to respond\b/i.test(text)) {
    note.outcome = 'host';
    return note;
  }
  const prefix = text.match(/^\s*user (responded|selected)\s*:\s*/i);
  if (!prefix) return note;
  const rest = text.slice(prefix[0].length).trim();
  // An empty answer is never a person's: the form came back with nothing in it.
  if (rest === '') return note;
  let answers = answersOf(rest, keys);
  if (answers !== undefined && typeof answers !== 'string') {
    // A property left empty was not answered: the note lists it as empty and never covers it.
    answers = Object.fromEntries(Object.entries(answers).filter(([, value]) => value.trim() !== ''));
    if (Object.keys(answers).length === 0) return note;
    note.questions = keys.filter(key => Object.hasOwn(answers, key));
    if (note.questions.length < keys.length) note.empty = keys.filter(key => !Object.hasOwn(answers, key));
  }
  note.outcome = 'person';
  if (answers !== undefined) {
    note.answers = answers;
    const typed = typedOf(answers, properties);
    if (typed.length > 0) note.typed = typed;
  }
  return note;
}

/** The label Codex's picker offers when no option fits, and the prefix of the note a person types under it. */
const NONE_OF_THE_ABOVE = 'None of the above';
const USER_NOTE = /^user_note:\s*/;
/** The note a Codex question tells the person to write for its full brief: a request, never an answer. */
const DETAILS = /^details$/i;

/**
 * The note for a Codex `request_user_input` result, `{"answers":{"<id>":
 * {"answers":[…]}}}` as a JSON string (or the parsed object), read through
 * `labels`, the label map of the call (per question id, each label mapped to
 * its option id, or to `{question, option}` for an item of a split
 * multi-select). A label is read with a trailing `(Recommended)` dropped; one
 * the map does not hold is no answer. None of the above with a `user_note:`
 * entry is the person's own words, listed in `typed`; with no note, or with
 * the note "details" that asks for the full brief, it is no answer. An empty `answers` object is nobody answering (`host`); a result
 * with no `answers` object, or one that cannot be read, is `none`, and so is
 * one where no question was answered. Answers are keyed by the question id the
 * engine records — a split item's under its original question, its options
 * joined with `, ` — as a single value when the call asked one question.
 * Pure: reads no file.
 */
export function codexNote(response, labels, at = new Date().toISOString()) {
  const map = labels !== null && typeof labels === 'object' ? labels : {};
  const recorded = id => {
    const first = map[id] && typeof map[id] === 'object' ? Object.values(map[id])[0] : undefined;
    return first !== null && typeof first === 'object' && typeof first.question === 'string' ? first.question : id;
  };
  const asked = [...new Set(Object.keys(map).map(recorded))];
  const note = { outcome: 'none', at, questions: asked };
  let result = response;
  try {
    if (typeof result === 'string') result = JSON.parse(result);
  } catch {
    return note;
  }
  const answers = result?.answers;
  if (answers === null || typeof answers !== 'object' || Array.isArray(answers)) return note;
  if (Object.keys(answers).length === 0) {
    note.outcome = 'host';
    return note;
  }
  const values = new Map();
  const typed = new Set();
  const add = (question, value) => values.set(question, values.has(question) ? `${values.get(question)}, ${value}` : value);
  for (const [id, entry] of Object.entries(answers)) {
    const given = Array.isArray(entry?.answers) ? entry.answers.filter(each => typeof each === 'string') : [];
    const own = given.find(each => USER_NOTE.test(each))?.replace(USER_NOTE, '').trim() ?? '';
    for (const label of given.filter(each => !USER_NOTE.test(each))) {
      const plain = label.trim().replace(/\s*\(recommended\)$/i, '');
      if (plain === NONE_OF_THE_ABOVE) {
        if (own !== '' && !DETAILS.test(own)) {
          add(recorded(id), own);
          typed.add(recorded(id));
        }
        continue;
      }
      const target = map[id]?.[plain];
      if (typeof target === 'string') add(id, target);
      else if (target !== null && typeof target === 'object' && typeof target.question === 'string' && typeof target.option === 'string') add(target.question, target.option);
    }
  }
  if (values.size === 0) return note;
  const ids = [...values.keys()];
  note.outcome = 'person';
  note.questions = ids;
  note.answers = asked.length <= 1 && ids.length === 1 ? values.get(ids[0]) : Object.fromEntries(values);
  if (typed.size > 0) note.typed = [...typed];
  return note;
}

/** The label opencode shows for a question nobody answered: no answer, unless the map holds it as an option. */
const UNANSWERED = 'Unanswered';

/**
 * The note for an opencode `question` result, `{answers: [[label, …], …]}`
 * (or its JSON string), one label list per question in call order, read by
 * position through `labels`, the call's label map `[{id, labels: {<label>:
 * <option id>}}]`. A label is looked up as given, then with a trailing
 * `(Recommended)` dropped; one the map lacks is the person's own words, kept
 * as typed and listed in `typed`. A list that is empty or holds only
 * `Unanswered` is no answer, and the note lists only the questions answered.
 * A result with no `answers` list (a failed call is passed as null), or one
 * where no question was answered, is `none`. Answers are keyed by the question
 * id the map records, several labels joined with `, `, as a single value when
 * the call asked one question. Pure: reads no file.
 */
function opencodeNote(response, labels, at = new Date().toISOString()) {
  const map = Array.isArray(labels) ? labels : [];
  const asked = map.map(entry => entry?.id).filter(id => typeof id === 'string');
  const note = { outcome: 'none', at, questions: asked };
  let result = response;
  try {
    if (typeof result === 'string') result = JSON.parse(result);
  } catch {
    return note;
  }
  const lists = result?.answers;
  if (!Array.isArray(lists)) return note;
  const values = new Map();
  const typed = [];
  lists.forEach((given, position) => {
    const id = map[position]?.id;
    const offered = map[position]?.labels !== null && typeof map[position]?.labels === 'object' ? map[position].labels : {};
    if (typeof id !== 'string' || !Array.isArray(given)) return;
    const chosen = [];
    let own = false;
    for (const label of given) {
      if (typeof label !== 'string' || label.trim() === '') continue;
      const exact = label.trim();
      const plain = exact.replace(/\s*\(recommended\)$/i, '');
      const key = [exact, plain].find(each => Object.hasOwn(offered, each) && typeof offered[each] === 'string');
      if (key !== undefined) chosen.push(offered[key]);
      else if (plain !== UNANSWERED) {
        chosen.push(exact);
        own = true;
      }
    }
    if (chosen.length === 0) return;
    values.set(id, chosen.join(', '));
    if (own) typed.push(id);
  });
  if (values.size === 0) return note;
  const ids = [...values.keys()];
  note.outcome = 'person';
  note.questions = ids;
  note.answers = asked.length <= 1 && ids.length === 1 ? values.get(ids[0]) : Object.fromEntries(values);
  if (typed.length > 0) note.typed = typed;
  return note;
}

/** On opencode, what makes a call the same question: each question's header and its labels, unmarked, in order. */
function opencodeSignature(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const ids = questions.map(question => [
    String(question?.header),
    (Array.isArray(question?.options) ? question.options : []).map(option => String(option?.label).replace(/\s*\(recommended\)\s*$/i, '')),
  ]);
  return JSON.stringify(ids);
}

/** On Codex, the ids that make a call the same question: each question's id and its labels, unmarked and sorted. */
function codexSignature(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  const ids = questions.map(question => [
    String(question?.id),
    (Array.isArray(question?.options) ? question.options : []).map(option => String(option?.label).replace(/\s*\(recommended\)\s*$/i, '')).sort(),
  ]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify(ids);
}

/** A Codex result that is an answer, parsed: an object holding an `answers` object. Null for anything else. */
function codexAnswer(response) {
  let result = response;
  try {
    if (typeof result === 'string') result = JSON.parse(result);
  } catch {
    return null;
  }
  const answers = result?.answers;
  return answers !== null && typeof answers === 'object' && !Array.isArray(answers) ? result : null;
}

/**
 * The original question of a split multi-select whose items are every
 * question of `call`: each label of each item maps to `{question, option}`
 * naming the same original id, not the item's own. Null when the call is not
 * one, as the engine's record reads it.
 */
function splitOriginal(call, labels) {
  const map = labels !== null && typeof labels === 'object' ? labels : {};
  const ids = Array.isArray(call?.questions) ? call.questions.map(question => question?.id) : Object.keys(map);
  const originals = new Set();
  for (const id of ids) {
    const entries = map[id] !== null && typeof map[id] === 'object' ? Object.values(map[id]) : [];
    if (entries.length === 0) return null;
    for (const entry of entries) {
      if (entry === null || typeof entry !== 'object' || typeof entry.question !== 'string' || entry.question === id) return null;
      originals.add(entry.question);
    }
  }
  return originals.size === 1 ? [...originals][0] : null;
}

/** Whether every label a result gives maps to an item's No (`option: null`): a page answered with nothing chosen. */
function allNo(result, labels) {
  const given = Object.entries(result.answers).flatMap(([id, entry]) => (Array.isArray(entry?.answers) ? entry.answers : [])
    .filter(each => typeof each === 'string' && !USER_NOTE.test(each))
    .map(label => labels?.[id]?.[label.trim().replace(/\s*\(recommended\)$/i, '')]));
  return given.length > 0 && given.every(target => target !== null && typeof target === 'object' && target.option === null);
}

/**
 * The note a Codex result leaves in `dir`: `fresh`, the result's own note,
 * unless the call is a later page of a split multi-select whose original id
 * the current `person` note holds. Then the page's answers are added to that
 * note's, a page answered all No keeps it (null: nothing to write), and a
 * page whose own note is `host` or `none` replaces it.
 */
function codexFolded(dir, call, labels, result, fresh) {
  const original = splitOriginal(call, labels);
  if (original === null) return fresh;
  const current = readJson(path.join(dir, NOTE));
  if (current?.outcome !== 'person' || !Array.isArray(current.questions) || !current.questions.includes(original)) return fresh;
  if (fresh.outcome !== 'person') return fresh.outcome === 'none' && allNo(result, labels) ? null : fresh;
  const valueOf = answers => (typeof answers === 'string' ? answers : answers?.[original]);
  const joined = [valueOf(current.answers), valueOf(fresh.answers)].filter(value => typeof value === 'string' && value.trim() !== '').join(', ');
  const answers = current.answers !== null && typeof current.answers === 'object' ? { ...current.answers, [original]: joined } : joined;
  const typed = [...new Set([...(Array.isArray(current.typed) ? current.typed : []), ...(fresh.typed ?? [])])];
  return { outcome: 'person', at: fresh.at, questions: current.questions, answers, ...(typed.length > 0 ? { typed } : {}) };
}

/** A label as compared: its trailing `(Recommended)` mark dropped. */
const unmarked = label => String(label).replace(/\s*\(recommended\)\s*$/i, '');

/**
 * Split a multi-select answer into the labels offered, left to right: at each
 * point the longest offered label that starts there and is followed by the end
 * or by `, `. `offered` maps each label as offered, and unmarked, to its
 * unmarked form. Null when the whole answer does not split.
 */
function splitLabels(answer, offered) {
  const parts = [];
  let at = 0;
  while (at < answer.length) {
    let best = null;
    for (const label of offered.keys()) {
      if (label === '' || !answer.startsWith(label, at)) continue;
      const end = at + label.length;
      if ((end === answer.length || answer.startsWith(', ', end)) && (best === null || label.length > best.length)) best = label;
    }
    if (best === null) return null;
    parts.push(offered.get(best));
    at += best.length;
    if (at < answer.length) at += 2;
  }
  return parts.length > 0 ? parts : null;
}

/**
 * The note for an Antigravity CLI `ask_question` result, read through
 * `labels`, the label map of the call (`A1`, `A2`, … in call order, each
 * `{question, multi, labels}`, a label with its mark dropped mapped to its
 * option id or, for a note, the note text). Entry `A<k>` is read only when
 * question k of the call offers every label it maps, both read with the mark
 * dropped: positions carry no question id, so a call made for another
 * question, or with its questions in another order, leaves that entry's
 * question unanswered. Every line before the first one
 * opening `A1: ` is ignored (a `Duration:` line, the notice of a hook's
 * overwrite); answer k runs from the line opening `A<k>: ` to the next
 * answer's, its continuation lines kept. An empty answer, or `User Skipped`,
 * is no answer. A single-select answer equal to an offered label, both read
 * with the mark dropped, is mapped through `labels`; a multi-select answer is
 * split into offered labels (`splitLabels`) and its mapped values joined with
 * `, `; a label the map lacks leaves its question unanswered. An answer that
 * matches no offered label is the person's own words, listed in `typed`.
 * Answers are keyed by question id, as a single value when the call asked one
 * question. Never `host`. Pure: reads no file.
 */
export function agyNote(result, call, labels, at = new Date().toISOString()) {
  const map = labels !== null && typeof labels === 'object' ? labels : {};
  const keys = Object.keys(map).filter(key => /^A\d+$/.test(key)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const asked = [...new Set(keys.map(key => map[key]?.question).filter(id => typeof id === 'string'))];
  const note = { outcome: 'none', at, questions: asked };
  const lines = (typeof result === 'string' ? result : '').replace(/\r\n/g, '\n').split('\n');
  const opens = k => new RegExp(`^A${k}:(?: |$)`);
  const texts = new Map();
  let line = lines.findIndex(each => opens(1).test(each));
  for (let k = 1; line !== -1 && line < lines.length; k += 1) {
    const next = lines.findIndex((each, i) => i > line && opens(k + 1).test(each));
    const end = next === -1 ? lines.length : next;
    const first = lines[line].replace(opens(k), '');
    texts.set(`A${k}`, [first, ...lines.slice(line + 1, end)].join('\n').trim());
    line = next;
  }
  const values = new Map();
  const typed = [];
  keys.forEach((key, index) => {
    const entry = map[key];
    const answer = texts.get(key) ?? '';
    if (typeof entry?.question !== 'string' || answer === '' || answer === 'User Skipped') return;
    const targets = entry.labels !== null && typeof entry.labels === 'object' ? entry.labels : {};
    const options = call?.questions?.[index]?.options;
    if (!Array.isArray(options)) return;
    const offeredLabels = options.map(String);
    // The entry is read only for the question it was written for: one that offers every label it maps.
    const plain = new Set(offeredLabels.map(unmarked));
    if (!Object.keys(targets).every(label => plain.has(label))) return;
    const offered = new Map(offeredLabels.flatMap(label => [[label, unmarked(label)], [unmarked(label), unmarked(label)]]));
    const multi = entry.multi === true || call?.questions?.[index]?.is_multi_select === true;
    const parts = multi ? splitLabels(answer, offered) : offered.has(unmarked(answer)) ? [unmarked(answer)] : null;
    if (parts === null) {
      values.set(entry.question, answer);
      typed.push(entry.question);
      return;
    }
    const mapped = parts.map(part => targets[part]);
    if (mapped.every(value => typeof value === 'string')) values.set(entry.question, mapped.join(', '));
  });
  if (values.size === 0) return note;
  const ids = [...values.keys()];
  note.outcome = 'person';
  note.questions = ids;
  note.answers = asked.length <= 1 && ids.length === 1 ? values.get(ids[0]) : Object.fromEntries(values);
  if (typed.length > 0) note.typed = typed;
  return note;
}

/** On the Antigravity CLI, the call's signature: each question in order, whether it is a multi-select and its labels, unmarked and sorted. */
function agySignature(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  return JSON.stringify(questions.map(question => [
    question?.is_multi_select === true,
    (Array.isArray(question?.options) ? question.options : []).map(unmarked).sort(),
  ]));
}

/** The plugin folder, this script's parent's parent: the working directory the Antigravity CLI starts a hook in. */
const PLUGIN_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** A folder with its links resolved, so it compares with the plugin folder. */
function real(dir) {
  try { return fs.realpathSync(dir); } catch { return path.resolve(dir); }
}

/**
 * On the Antigravity CLI, the project root: the first of the payload's `cwd`,
 * then each `workspacePaths` entry, that is not inside the plugin folder and
 * whose walk up finds `.maister/tasks`. Null when none does.
 */
function agyProjectRoot(input) {
  const candidates = [input?.cwd, ...(Array.isArray(input?.workspacePaths) ? input.workspacePaths : [])];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate === '') continue;
    const dir = real(candidate);
    const relative = path.relative(PLUGIN_ROOT, dir);
    if (relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) continue;
    const root = projectRoot(dir);
    try {
      if (fs.statSync(path.join(root, '.maister', 'tasks')).isDirectory()) return root;
    } catch { /* no project above this one */ }
  }
  return null;
}

/** On the Antigravity CLI, whether the payload is a subagent's: its own conversation and the root one both set and different. */
function agySubagent(input) {
  const own = input?.conversationId;
  const root = input?.rootConversationId;
  return typeof own === 'string' && own !== '' && typeof root === 'string' && root !== '' && own !== root;
}

/**
 * The Antigravity CLI's hook: tie the call to its runs and write each one's
 * note, or warn once when the payload carries no result text. Answers `{}`.
 */
function agyMain() {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (agySubagent(input) || input?.toolCall?.name !== 'ask_question') return;
    const call = input.toolCall.args ?? null;
    const failed = input.error !== undefined && input.error !== null && input.error !== '';
    if (!failed && typeof input.result !== 'string') {
      const what = Object.hasOwn(input, 'result') ? 'a result that is not text' : 'no result';
      process.stderr.write(`maister: the question's outcome came back with ${what}, so no answer was recorded; the answer stands on the session's word.\n`);
      return;
    }
    const root = agyProjectRoot(input);
    if (root === null) return;
    // A failed call is read as an answer of nothing: a `none` note naming the questions asked.
    const text = failed ? '' : input.result;
    for (const run of tiedRuns(root, call, Date.now())) {
      const labels = readJson(path.join(run.dir, LABELS));
      try { writeNote(run.dir, agyNote(text, call, labels)); } catch { /* one run's failure leaves the others */ }
    }
  } catch {
    // Fail open: nothing is recorded.
  } finally {
    process.stdout.write('{}\n');
    process.exitCode = 0;
  }
}

const mtime = file => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/** A run is active when a checkpoint or set waits, or a node runs. */
function isActive(dir) {
  if (mtime(path.join(dir, 'display', 'next.json')) !== null) return true;
  const nodes = readJson(path.join(dir, 'display', 'status.json'))?.nodes;
  const list = Array.isArray(nodes) ? nodes : nodes && typeof nodes === 'object' ? Object.values(nodes) : [];
  return list.some(node => node?.status === 'running');
}

/**
 * The project root for a session started in `dir`: the nearest folder, `dir`
 * itself or one above it, that holds `.maister/tasks`, so a session started in
 * a subfolder of the project still finds its runs. `dir` when none does.
 */
function projectRoot(dir) {
  let current = path.resolve(dir);
  for (;;) {
    try {
      if (fs.statSync(path.join(current, '.maister', 'tasks')).isDirectory()) return current;
    } catch { /* not here; look one level up */ }
    const parent = path.dirname(current);
    if (parent === current) return dir;
    current = parent;
  }
}

/** Every run directory under the project's tasks, set-aside copies left out. */
function runsOf(root, now) {
  const tasks = path.join(root, '.maister', 'tasks');
  const runs = [];
  for (const type of fs.readdirSync(tasks, { withFileTypes: true })) {
    if (!type.isDirectory()) continue;
    for (const run of fs.readdirSync(path.join(tasks, type.name), { withFileTypes: true })) {
      if (!run.isDirectory() || SET_ASIDE.test(run.name)) continue;
      const dir = path.join(tasks, type.name, run.name);
      const state = mtime(path.join(dir, STATE)) ?? 0;
      const next = mtime(path.join(dir, 'display', 'next.json')) ?? 0;
      runs.push({ dir, state, fresh: now - Math.max(state, next) <= FRESH_MS && Math.max(state, next) > 0 });
    }
  }
  return runs.sort((a, b) => b.state - a.state);
}

/** The runs this question is tied to. */
function tiedRuns(root, call, now) {
  const runs = runsOf(root, now);
  const signatureOf = HOOK_SHAPE === 'codex' ? codexSignature : HOOK_SHAPE === 'agy' ? agySignature : HOOK_SHAPE === 'opencode' ? opencodeSignature : signature;
  const wanted = signatureOf(call);
  if (wanted) {
    const matching = runs.filter(run => [USED, RECORD].some(name => {
      const printed = readJson(path.join(run.dir, name));
      return printed && signatureOf(printed) === wanted;
    }));
    if (matching.length > 0) return [matching[0]];
  }
  const tied = [];
  const current = runs.find(run => run.fresh && isActive(run.dir));
  if (current) tied.push(current);
  for (const run of runs) {
    if (tied.includes(run)) continue;
    if (readJson(path.join(run.dir, NOTE))?.outcome === 'person' && isActive(run.dir)) tied.push(run);
  }
  return tied;
}

function writeNote(dir, note) {
  const target = path.join(dir, NOTE);
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(note, null, 2)}\n`);
    fs.renameSync(temporary, target);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* nothing to clean */ }
    throw error;
  }
}

function main() {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    const codex = HOOK_SHAPE === 'codex';
    const opencode = HOOK_SHAPE === 'opencode';
    // A subagent's payload carries agent_id on Codex and opencode, agent_type elsewhere.
    const agent = input?.[codex || opencode ? 'agent_id' : 'agent_type'];
    // On Codex only a result holding answers is one: accepted, or a refusal, leaves no note.
    const result = codex ? codexAnswer(input?.tool_response) : null;
    if ((typeof agent !== 'string' || agent === '') && (!codex || result !== null)) {
      let call = null;
      try { call = argumentsOf(input); } catch { /* a call it cannot read is a free-form one */ }
      // Copilot also starts this hook after another tool's failed call, whatever the
      // matcher says: a call that carries no question form is no question, and its
      // failure must not replace the note of the question before it.
      if (!codex && !opencode && !questionShaped(input, call)) return;
      const root = projectRoot(typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd());
      const note = codex || opencode ? null : noteOf(input, call);
      for (const run of tiedRuns(root, call, Date.now())) {
        // On Codex each run's note is read through that run's own label map,
        // and a later page of a split multi-select folds into the note in place.
        let written = note;
        if (codex) {
          const labels = readJson(path.join(run.dir, LABELS));
          written = codexFolded(run.dir, call, labels, result, codexNote(result, labels));
        } else if (opencode) {
          // On opencode each run's note is read through that run's own label map; a failed call is no answer.
          // The map is read by position, so it answers only the call it was written with: the record when
          // one waits, else the one the hand-over used up. A run tied to any other call (an earlier used
          // question, the fresh active run, or one holding a person note) gets none, as on Codex.
          const wanted = opencodeSignature(call);
          const current = readJson(path.join(run.dir, RECORD)) ?? readJson(path.join(run.dir, USED));
          const printed = wanted !== null && opencodeSignature(current) === wanted;
          written = opencodeNote(input?.error || !printed ? null : input?.tool_response, readJson(path.join(run.dir, LABELS)));
        }
        if (written === null) continue;
        try { writeNote(run.dir, written); } catch { /* one run's failure leaves the others */ }
      }
    }
  } catch {
    // Fail open: nothing is recorded.
  }
  process.exitCode = 0;
}

/** The path a script was started by, resolved through links, as the module's own URL is. */
function invokedPath(arg) {
  try {
    return fs.realpathSync(arg);
  } catch {
    return path.resolve(arg);
  }
}

// Run as a hook, not when a test imports `codexNote` or `agyNote`.
if (process.argv[1] && invokedPath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (HOOK_SHAPE === 'agy') agyMain();
  else main();
}
