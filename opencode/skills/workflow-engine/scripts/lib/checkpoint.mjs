/**
 * The checkpoint's projections: what each surface shows, rendered from the one
 * structured object `gate-brief` builds and from nothing else.
 *
 * Why this module exists. A gate used to be rendered three ways from state by
 * three code paths — the in-session question, its option texts and the driven line —
 * and a fourth surface would have needed a fourth. Each renderer chose for
 * itself what to show, and the choices drifted: the question grew to eight lines
 * with paths while the option text beside it filled 2,000 characters with every risk.
 * Now `gate-brief` decides *what* the checkpoint is, once, as data
 * (`buildCheckpoint`), and this module decides only *how* each surface lays it
 * out. A surface added later — a cockpit card, an editor panel — reads the same
 * object and makes its own layout, and no surface re-derives anything from state.
 *
 * The surfaces and their budgets:
 *
 * - **rich** (a picker that lists four options, each with a description, and
 *   shows no preview): the question is the checkpoint at a glance — *Done*,
 *   *Found* (the closed step's summary), *Next*, the full suite owed to the
 *   project's CI, *Review*, up to three risks still open, a stop first, one
 *   counted line for what a later step handles, how many fixes the run applied
 *   with up to three of them, up to three decisions the run made and one
 *   counted line for the user's own choices — then the ask, all within
 *   `QUESTION_MAX` characters. Every item is shown whole, never cut mid-word:
 *   when the room runs short, whole items give way from the end to a count,
 *   the decisions and then the fixes before the risks; *Found* and *Done* give
 *   up whole sentences last. *Next*, the owed suite and the ask are never cut.
 *   Each option's description says what choosing it does, the recommended
 *   one's why; More details writes out the full brief when chosen.
 * - **plain** (a picker that shows labels only): the same selection carried in
 *   the question, the ask last so it stays on screen, and each option's title
 *   carrying its consequence after a dash.
 * - **more details**: the full brief, written out when More details is chosen.
 * - **request**: the driven gate request, whole — question, options, and the
 *   checkpoint beside the one-line summary older readers take.
 * - **panel**: the glance an editor extension draws above the question, fitted
 *   to the rows Claude Code allows there (`PANEL_ROWS`) — a gate's, or a
 *   question set's step and count.
 *
 * Pure: no I/O; it imports the declared shapes the request is held to, and the
 * path arithmetic that names a kept file from the project root. Zero
 * dependencies, Node >= 20.
 */

import path from 'node:path';
import { projectRootOf } from '../../../../lib/run-dirs.mjs';
import { CODEX_ASK, OPENCODE_ASK, REQUEST_SUGGESTION, keysOf } from './interface-shapes.mjs';
import { secondCheckDetails } from './second-check-shown.mjs';
import { answerPatch, classWords, creditOf, hostLabel, leaningSentence, questionShown, riskText, withDetail } from './items.mjs';
import { choiceHeader, outcomeOf, wordsHeader } from './display.mjs';
import { settledWords } from './settled-points.mjs';
import { SAME_FIX, firstAmong, fixGroups, leavesOpen, leftWords, markedAmong, marksOf, pointLines, shownGroups, weightOpening } from './risk-weight.mjs';

/**
 * Most characters of a question on the picker with descriptions. Claude Code
 * draws about the first 2,000 characters of a question and ends the rest in
 * "…", whatever the window; the room left under that is for the options.
 */
export const QUESTION_MAX = 1800;

/** Most characters of an option's description on that picker, kept to whole sentences. */
export const DESCRIPTION_MAX = 300;

/** How many decisions the run made a glance shows. */
const DECIDED_CAP = 3;

/** What closes a *Found* or *Done* sentence cut to keep a question within its room. */
export const SENTENCE_CUT = '(The rest is under More details.)';

/** How long a recommendation's reason may run in a labels-only title before it is cut. */
const REASON_MAX = 120;

/** An abbreviation whose full stop ends no sentence, read off the text before it. */
const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf)$/i;

/** How many open risks a glance shows. */
export const RISK_CAP = 3;

/** How many fixes the run applied a glance lists under their count. */
const FIXED_CAP = 3;

/** How many lines of a change that are not done a question lists, and how much of each; More details has all of them whole. */
const ASKED_CAP = 3;
const ASKED_TEXT = 120;

/** The words the count of a change's lines opens with. */
const ASKED_HEADING = 'You asked for';

/** The heading over the lines of a change whose reply became another one since the person read it. */
const UPDATED_HEADING = 'Changes you asked for, updated since you last saw them';

/** The heading over the lines approved at an earlier checkpoint while not done. */
const EARLIER_HEADING = 'Changes not finished when you approved them';

/** The heading over the choices the run made that wait for the user's approval. */
const HELD_HEADING = 'Held for your approval';

/** The heading over what a closed step drafted for the person to confirm. */
export const STORIES_HEADING = 'Stories to confirm';

/** The heading over the fixes, which the run applied without asking and decided nothing by. */
const FIXED_HEADING = 'Fixed by the run';

/** The heading over the risks a later step of the run settles, and how a glance counts them. */
const LATER_HEADING = 'Handled by a later step';

/** How the recommended option's description closes: the reason the closing step gave for it. */
export const WHY_RECOMMENDED = 'Why recommended: ';

/** How a risk that recommends stopping opens, wherever risks are listed. */
const STOP_MARK = 'Recommends stopping: ';

/** How many of the user's choices that differ from the recommendation are named. */
const DIFFERS_CAP = 2;

/**
 * The word after a decision an audit or a default settled. A decision the run
 * settled is followed by the title of the step that recorded it instead: one
 * word for the run would credit a fix verification applied, or a plan's wave
 * order, to whichever step that word names.
 */
const SOURCE_WORD = { audit: 'audit', default: 'default' };

/** Who settled a group of decisions, as a heading names them. */
const SOURCE_HEADING = { run: 'the run', audit: 'the audit' };

/** Where the recommended option says so, in its label. */
export const RECOMMENDED_MARK = ' (Recommended)';

/** Every trailing "(Recommended)" on a label, however many and in any case. */
const TRAILING_MARKS = /(?:\s*\(recommended\))+\s*$/i;

/** `label` without the marks it ends with: what a writer put in the label is never doubled. */
export function unrecommended(label) {
  return typeof label === 'string' ? label.replace(TRAILING_MARKS, '') : label;
}

/**
 * `label` with the one `RECOMMENDED_MARK` it is owed: any it already ends with
 * dropped first, so a label a writer marked by hand and also flagged
 * `recommended` reads the mark once.
 */
export function markedLabel(label, recommended) {
  const bare = unrecommended(label);
  return recommended ? `${bare}${RECOMMENDED_MARK}` : bare;
}

/** The id of the request for the full brief, which is never an answer. */
export const MORE_DETAILS_ID = 'more-details';

/** What a question says when every option slot is taken. */
export const DETAILS_TYPED = 'Type "details" for the full brief.';

/** How many options each profile's tool lists. */
const PICKER_SLOTS = { rich: 4, plain: Infinity };

/** The fewest options a picker lists; a revise with fewer suggestions asks for its note typed. */
const PICKER_MIN = 2;

/** The order options are listed in, after the recommended one: on, back, out. */
const EFFECT_ORDER = { continue: 0, revise: 1, stop: 2 };

/** What More details says it does. */
const DETAILS_DESCRIPTION = 'Shows the full brief, risks included, then asks this again. Nothing is recorded.';

/** More details on the tool with descriptions, where the brief comes back as the question itself. */
const RICH_DETAILS_DESCRIPTION = 'Asks this again with the full brief in the question. Nothing is recorded.';

/**
 * The rows a panel drawn above the question may fill, and how a line is
 * counted against them. Claude Code holds what an extension draws around its
 * question dialog to twelve rows, a text counting one row plus one for every
 * forty characters it runs to, and refuses a tree over that whole — drawing its
 * own dialog alone. Two rows go to the panel's border. Measured, not
 * documented, so it is re-measured when Claude Code changes; a character is a
 * UTF-16 unit, the larger of the two counts.
 */
export const PANEL_ROWS = 10;
export const ROW_CHARS = 40;

/** The rows one line of a panel costs. */
export function rowsOf(text) {
  return 1 + Math.floor(text.length / ROW_CHARS);
}

/**
 * The most rows each panel line may take, in the order lines are fitted:
 * title, headline, next, review, counts. The title has two, so a step's whole
 * title fits beside its checkpoint label rather than being cut a row short.
 */
const PANEL_SHARES = { title: 2, headline: 3, next: 2, review: 2, counts: 1 };

/** The order a panel's lines are drawn in. */
const PANEL_ORDER = ['title', 'headline', 'counts', 'next', 'review'];

/** The most rows each line of a question set's panel may take: the step, then the first question's header and the count. */
const QUESTION_SHARES = { title: 2, questions: 2 };

// ---------------------------------------------------------------------------
// the pieces every layout shares
// ---------------------------------------------------------------------------

/**
 * What an answer leads to when the definition gives no sentence for it, by
 * the option's effect and where the run then stands. None names a step: the
 * person reads what the answer does for them, and the checkpoint keeps what
 * re-runs as data.
 */
export const OUTCOMES = Object.freeze({
  continue: 'Approves this and goes on.',
  finishes: 'Approves this and finishes the run.',
  waits: 'Approves this; the run then waits for other work still running.',
  revise: 'Sends it back with your note, then asks you again.',
  round: 'Sends it back, then asks you again.',
  stop: 'Ends the run here.',
});

/**
 * The one sentence saying what choosing `option` of `gate` leads to: the
 * definition's `display.option_outcomes.<gate>.<option>` word for word when
 * it gives one, else the default for `effect` (`OUTCOMES`). `end` says the run
 * ends after a continue, `waiting` that it then waits on work outside this
 * stretch, `parent` names the workflow that started this run (a continue that
 * ends it lets the parent go on; a stop stops it too), and `note: false` marks
 * a revise that asks no note, as a drawing round. `display` is the merged
 * display block (`displayOf`), or nothing.
 */
export function optionOutcome(display, gate, option, effect, { end = false, waiting = false, parent = null, note = true } = {}) {
  const given = outcomeOf(display ?? {}, gate, option);
  if (typeof given === 'string' && given !== '') return given;
  const named = typeof parent === 'string' && parent !== '' ? lowered(parent) : null;
  if (effect === 'revise') return note ? OUTCOMES.revise : OUTCOMES.round;
  if (effect === 'stop') return named ? `Stops this run and ${named}; nothing further runs.` : OUTCOMES.stop;
  if (waiting) return OUTCOMES.waits;
  if (end) return named ? `Approves this and ends this run; ${named} goes on.` : OUTCOMES.finishes;
  return OUTCOMES.continue;
}

/**
 * What a continue does to the choices held for approval (`checkpoint.held`),
 * as a bare phrase each caller sets in its own sentence: "approves 2 held
 * choices", and for a held question with no choice yet, that it stays held
 * until a revise of its step supplies one — or '' when nothing is held.
 */
export function approvesHeld(held) {
  const list = Array.isArray(held) ? held : [];
  const open = list.filter(entry => entry?.no_choice === true).length;
  const chosen = list.length - open;
  const parts = [];
  if (chosen) parts.push(`approves ${chosen} held ${chosen === 1 ? 'choice' : 'choices'}`);
  if (open) {
    parts.push(`leaves ${open} held ${open === 1 ? 'question' : 'questions'} with no choice yet held until a revise of `
      + `${open === 1 ? 'its step' : 'their steps'} supplies one`);
  }
  return parts.join('; ');
}

/**
 * An option's label as written and — on a continue at a checkpoint holding
 * choices for approval — that it approves them (`approvesHeld`).
 */
function approvingLabel(checkpoint, option) {
  const approving = option.effect === 'continue' ? approvesHeld(checkpoint.held) : '';
  return approving ? `${option.label} — ${approving}` : option.label;
}

/** `A`, `A and B`, `A, B and C`. */
function andList(names) {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** `text` cut at a word to at most `max` characters, an ellipsis marking the cut. */
export function clip(text, max) {
  if (text.length <= max) return text;
  let cut = text.slice(0, Math.max(0, max - 1));
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const word = cut.lastIndexOf(' ');
  return `${(word > max / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}

/** What a question says of a project with no tests to run, and what its checkpoint's `no_tests` opens with; why, and where they were looked for, is under More details. */
export const NO_TESTS = 'This project has no tests to run.';

/** What a question says of a suite that did not run in full: owed to the project's CI, or no tests to run; '' for neither. */
function suiteLine(checkpoint) {
  if (typeof checkpoint.owed_suite === 'string') return checkpoint.owed_suite;
  return typeof checkpoint.no_tests === 'string' ? NO_TESTS : '';
}

/**
 * A recommendation's reason as a labels-only title carries it: whole when it
 * fits `REASON_MAX`, else the sentences that fit, else up to the last clause
 * boundary that fits (a semicolon, a colon, a spaced dash or a comma) when at
 * least half the room is kept, else whole. It is never cut inside a phrase or
 * a word, and carries no ellipsis; More details carries the reason whole.
 */
function reasonText(text) {
  if (text.length <= REASON_MAX) return text;
  const ends = [...text.slice(0, REASON_MAX).matchAll(/[.!?](?=\s)/g)]
    .filter(end => !ABBREVIATION.test(text.slice(0, end.index)));
  if (ends.length) return text.slice(0, ends.at(-1).index + 1);
  const clauses = [...text.slice(0, REASON_MAX).matchAll(/[;:,]| — /g)]
    .map(each => text.slice(0, each.index).replace(/[\s.,;:!?—–-]+$/, ''))
    .filter(kept => kept.length >= REASON_MAX / 2);
  return clauses.length ? clauses.at(-1) : text;
}

/** `text` as a sentence of its own: a capital first letter and a closing stop. */
export function sentenceOf(text) {
  const opened = text.trim().charAt(0).toUpperCase() + text.trim().slice(1);
  return /[.!?]$/.test(opened) ? opened : `${opened}.`;
}

/**
 * A step's title as a sentence names it: its first letter lower-cased unless
 * it opens an acronym, and no article in front. An article fits only some
 * titles — "the specification", but never "the choosing the checks" or "the
 * publish" — and the words alone cannot tell which ("Failing test" against
 * "Running tests"), so every generated sentence names a step the way a
 * definition's own labels do: "Runs verification next", "Continue to
 * choosing the checks".
 */
export function lowered(title) {
  if (title.length > 1 && title[1] === title[1].toUpperCase() && /[A-Z]/.test(title[1])) return title;
  return title.charAt(0).toLowerCase() + title.slice(1);
}

/** The steps a *Next* line says a way skips, as `nextText` ends it. */
const SKIPPED_STEPS = / \(skipping .*\)$/;

/** The *Next* text: the node that runs and the work skipped on the way, or where the run is instead. */
function nextText(next) {
  if (!next) return 'unknown — the workflow changed since this run started';
  if (next.waiting?.length) return `waiting on ${andList(next.waiting.map(each => each.title))}`;
  const skipped = next.skipped?.length ? ` (skipping ${andList(next.skipped.map(each => each.title))})` : '';
  return `${next.end ? 'end of the run' : next.title}${skipped}`;
}

/**
 * The *Review* text: the files to open, each by its path inside the task
 * folder. `companion` says how an HTML companion is named — "beside it" on a
 * surface that can be short, its file name on one that is read whole.
 */
function reviewText(review, companion) {
  if (!review?.length) return '';
  const name = html => html.split('/').pop();
  return review.map(each => {
    if (!each.html) return each.path;
    const beside = each.html.split('/').slice(0, -1).join('/') === each.path.split('/').slice(0, -1).join('/');
    if (companion === 'beside') return `${each.path} (HTML beside it)`;
    return `${each.path} (HTML: ${beside ? name(each.html) : each.html})`;
  }).join(', ');
}

/**
 * The decisions the run, the audits and the defaults settled, in that order,
 * each with its `source`: the step that settled it for the run's own, read off
 * the closed steps it came from, else the word for who did.
 */
function decided(checkpoint) {
  const groups = checkpoint.decisions ?? {};
  const titles = new Map((checkpoint.closed ?? []).map(each => [each.node, each.title]));
  const source = (by, item) => (by === 'run'
    ? (titles.has(item.node) ? lowered(titles.get(item.node)) : null)
    : SOURCE_WORD[by] ?? by);
  return ['run', 'audit', 'default'].flatMap(by => (groups[by] ?? []).map(item => ({ ...item, by, source: source(by, item) })));
}

/**
 * How many decisions the panel counts: the run's, the audits' and the
 * defaults', and the user's own choices, which the glance counts on a line of
 * their own — so the panel never reads "0 decided" over "You made 4 choices".
 */
function decidedCount(checkpoint) {
  return decided(checkpoint).length + (checkpoint.decisions?.operator?.count ?? 0) + hostAnswers(checkpoint).length;
}

/** The questions a host answered while nobody was there, each as the brief recorded it. */
function hostAnswers(checkpoint) {
  const items = checkpoint.decisions?.host;
  return Array.isArray(items) ? items : [];
}

/** The host answers in one line a glance carries: how many, and where the rest is. '' when none. */
function hostLine(checkpoint) {
  const count = hostAnswers(checkpoint).length;
  return count ? `Answered by the host: ${count} — see More details` : '';
}

/**
 * The heading over the decisions shown, naming every source among them: an
 * audit's findings under "Decided by the run" credited the run with what the
 * audit settled. "Decided by the run and the audit", "Taken by default", or
 * either with ", or by default" when defaults sit beside them.
 */
function decidedHeading(items) {
  const sources = ['run', 'audit'].filter(by => items.some(item => item.by === by));
  const defaults = items.some(item => item.by === 'default');
  if (!sources.length) return 'Taken by default';
  return `Decided by ${andList(sources.map(by => SOURCE_HEADING[by]))}${defaults ? ', or by default' : ''}`;
}

/** A fix as a reader shows it: what was wrong, and what changed after the arrow. */
function fixText(fix) {
  if (fix.finding && fix.change) return `${fix.finding.replace(/\.$/, '')} → ${fix.change}`;
  return fix.finding ?? fix.change ?? '';
}

/**
 * One decision line: its text, whole, and where it was settled. A decision
 * that carries its class names it after the text, then the first sentence of why.
 */
function decisionLine(item) {
  const suffix = item.source ? ` — ${item.source}` : '';
  if (!item.class) return `- ${item.decision}${suffix}`;
  const lead = item.rationale ? `: ${leadOf(item.rationale)}` : '';
  return `- ${item.decision} (${classWords(item.class)})${lead}${suffix}`;
}

/** A text's first sentence, or the whole text when it has no sentence end. */
function leadOf(text) {
  const end = [...String(text).matchAll(/[.!?](?=\s|$)/g)].find(each => !ABBREVIATION.test(text.slice(0, each.index)));
  return end ? text.slice(0, end.index + 1) : String(text);
}

/**
 * The choices the run made that wait for the user's approval, each with the
 * step that holds it: `source` is that step's title, as a decision's is —
 * the entry's own `step`, else the title of the closed node it names.
 */
function heldOf(checkpoint) {
  const titles = new Map((checkpoint.closed ?? []).map(each => [each.node, each.title]));
  const stepOf = item => (typeof item.step === 'string' && item.step !== '' ? item.step : titles.get(item.node) ?? null);
  return (checkpoint.held ?? []).map(item => ({ ...item, source: stepOf(item) === null ? null : lowered(stepOf(item)) }));
}

/**
 * One held line at a glance, whole: the question, the choice made, and the
 * step. It is what a continue approves, so it is never cut.
 */
function heldLine(item) {
  const asked = item.question ? `${item.question}: ` : '';
  return `- ${asked}${item.decision}${item.source ? ` — ${item.source}` : ''}`;
}

/**
 * What the closed steps drafted for the person to confirm, in their order.
 */
export function storiesOf(checkpoint) {
  return (checkpoint.closed ?? []).flatMap(each => each.stories ?? []);
}

/**
 * The *Found* text: the summary of the closed step the *Done* sentence came
 * from — the one whose headline it is, as `gate-brief` picked it — on one
 * line. '' when no closed step's headline is the *Done* sentence, or when that
 * headline was drawn from the summary itself (the summary opens with it, an
 * ellipsis aside), so the same words are never shown twice.
 */
function foundOf(checkpoint) {
  const headline = checkpoint.headline;
  if (!headline) return '';
  const lead = (checkpoint.closed ?? []).find(each => each.headline === headline);
  const summary = String(lead?.summary ?? '').replace(/\s+/g, ' ').trim();
  if (!summary) return '';
  return summary.startsWith(headline.replace(/…$/, '').trimEnd()) ? '' : summary;
}

/**
 * `text` cut to at most `max` characters at the end of a sentence, closed by
 * `SENTENCE_CUT`; with no sentence end in reach, cut at a word. Only a
 * question that would otherwise run past its room is cut this way.
 */
export function sentencesWithin(text, max) {
  if (text.length <= max) return text;
  const room = Math.max(0, max - SENTENCE_CUT.length - 1);
  const ends = [...text.matchAll(/[.!?](?=\s|$)/g)]
    .filter(end => end.index < room && !ABBREVIATION.test(text.slice(0, end.index)));
  const kept = ends.length ? text.slice(0, ends.at(-1).index + 1) : clip(text, room);
  return `${kept} ${SENTENCE_CUT}`;
}

/** Marks a choice of the user's that accepted a risk before its step was sent back: a symbol, so no request carries it. */
export const BEFORE_SENT_BACK = Symbol('before the step was sent back');

/** `text`, the answer of `choice`, with the label of one given before its step was sent back. */
const choiceText = (choice, text) => (choice[BEFORE_SENT_BACK] ? `${text.replace(/\.$/, '')} (before the step was sent back)` : text);

/**
 * The user's own choices in one line: how many, and the ones that differ from
 * the recommendation, at most `DIFFERS_CAP` of them named. '' when the user
 * made none in this stretch.
 */
export function choicesLine(checkpoint) {
  const operator = checkpoint.decisions?.operator;
  const count = operator?.count ?? 0;
  if (!count) return '';
  const made = `You made ${count} ${count === 1 ? 'choice' : 'choices'}`;
  const differs = operator.not_recommended ?? [];
  if (!differs.length) return operator.all_recommended === false ? `${made}.` : `${made}, all as recommended.`;
  const named = differs.slice(0, DIFFERS_CAP).map(each => choiceText(each, each.decision)).join('; ');
  const verb = differs.length === 1 ? 'differs' : 'differ';
  return `${made}; ${differs.length} ${verb} from the recommendation: ${named.replace(/\.$/, '')}.`;
}

/** What opens the line of one answer a person gave to an open choice. */
const CHOSE = 'You chose: ';

/** The lengths a person's own words are cut to in a question short of room, in turn. */
const CHOSEN_WORDS = [160, 80, 40];

/**
 * The answers the checkpoint lists (`picks`), one line each: the question and
 * the answer as recorded. Past `max` characters the person's own words are cut,
 * never the question or a detail the document added: that detail is what the
 * person may not have seen.
 */
function chosenLines(checkpoint, max = Infinity) {
  return (checkpoint.picks ?? []).map(({ question, answer }) => {
    const { words, detail } = creditOf(answer);
    return `${CHOSE}${question} ${words.length <= max ? answer : detail === null ? clip(words, max) : withDetail(clip(words, max), detail)}`;
  });
}

/** The risks still open, a stop first, each marked as More details marks it. */
function openRisks(checkpoint) {
  const risks = checkpoint.risks ?? {};
  return [...(risks.stop ?? []).map(risk => ({ ...risk, risk: `${STOP_MARK}${risk.risk}`, stops: true })), ...(risks.open ?? [])];
}

/** The open risks a glance and the panel list: a product choice is asked as a question of its own, never listed as a risk. */
function listedRisks(checkpoint) {
  return openRisks(checkpoint).filter(risk => !risk.ways);
}

/**
 * The open product choices named beside a recommended stop, one line each:
 * they are asked only once the person goes on. In a question asked past them
 * (`past_choices`, set on the copy a picker draws from) each line says the
 * choice stays open. None beside any other question.
 */
function choicesAfterStop(checkpoint) {
  const open = openRisks(checkpoint).filter(risk => risk.ways);
  if (checkpoint.past_choices === true) return open.map(risk => `Stays open if you go on: "${risk.risk}"`);
  if (recommendedOption(checkpoint)?.effect !== 'stop') return [];
  return open.map(risk => `Open choice, asked if you go on: "${risk.risk}"`);
}

/**
 * The open points the person already went past at an earlier checkpoint
 * (`went_past`, set on the copy a picker draws from), in one line a glance
 * carries: how many, and where they are listed. '' when there is none.
 */
function pastLine(checkpoint) {
  const seen = shownGroups(listedRisks(checkpoint)).rest;
  const [count, other] = [seen.length, seen.filter(risk => risk.reworded).length];
  const words = other === 0 ? '' : count === 1 ? ', now in other words' : `, ${other} of them now in other words`;
  return count ? `${count} ${count === 1 ? 'risk' : 'risks'} you already saw at an earlier checkpoint${words}, under More details.` : '';
}

/**
 * What a later step of the run settles, in one line a glance carries: how
 * many, and where they are listed. '' when there is none. A count and never a
 * list: nothing here waits on the person, who is still told it is there.
 */
function laterLine(checkpoint) {
  const count = (checkpoint.risks?.later ?? []).length;
  return count ? `${count} ${LATER_HEADING.toLowerCase()}, under More details.` : '';
}

/**
 * What was settled before the question and what nobody has reviewed, a line
 * each, none when there is none: the points the run settled with a proof, those
 * the person had answered already, and the fixes no reviewer has read
 * (`unreviewed_fixes`). A settled point without a proof is only listed under
 * More details, as it always was.
 */
function settledLines(checkpoint) {
  const settled = (checkpoint.risks?.resolved ?? []).filter(risk => risk.proof !== undefined && risk.answered === undefined).length;
  const answered = (checkpoint.risks?.resolved ?? []).filter(risk => risk.answered !== undefined).length;
  const { count = 0, files } = checkpoint.unreviewed_fixes ?? {};
  const changed = files ? `${files} ${files === 1 ? 'file' : 'files'}` : '';
  return [
    ...(!count && changed ? [`Changes in ${changed} no reviewer has read.`] : []),
    ...(count ? [`${count} ${count === 1 ? 'fix' : 'fixes'} no reviewer has read${changed ? `, in ${changed}` : ''}.`] : []),
    ...(settled ? [`${settled} ${settled === 1 ? 'point' : 'points'} settled by the run, under More details.`] : []),
    ...(answered ? [`${answered} ${answered === 1 ? 'point' : 'points'} you already answered, under More details.`] : []),
  ];
}

/** The most items a glance lists of what it only tells: the choices gone past, and those that could not be asked. */
const TOLD_CAP = 3;

/**
 * What the checkpoint tells the person beside what it asks, each `{kind,
 * heading, counted, items, full}` when there is any: the product choices they
 * went past, still open at the run's last approval (`passed`), and those a
 * closed step's document marks that could not be asked (`unasked`), and that
 * git could not be read when the run started (`base_unread`), all set on
 * the copy a picker draws from. The last gives way first. `heading`, when there is one, stands over the glance's `items`, `counted`
 * in their place once the room runs short, and `full` is the block under
 * More details. Nothing here is asked, counted as a risk or recommended on.
 */
function toldOf(checkpoint) {
  const { passed = [], unasked = [], base_unread: unread = false } = checkpoint;
  const n = passed.length;
  const sentence = ({ question, why }) => `${question} ${capitalized(why)}.`;
  return [...(n === 0 ? [] : [{
    kind: 'passed',
    heading: `${n} ${n === 1 ? 'choice' : 'choices'} ${PASSED_WORDS}`,
    counted: `${n} ${n === 1 ? 'choice you went past is' : 'choices you went past are'} still open, under More details.`,
    items: passed.map(({ question }) => `- ${question}`),
    full: ['**Choices still open: you went on without choosing**', ...passed.map(({ question, ways, at }) => `- ${riskText({ risk: question, ways }).replace(/^Your choice: /, '')} (left open at "${at}")`)].join('\n'),
  }]), ...(unasked.length === 0 ? [] : [{
    kind: 'unasked',
    counted: `${unasked.length} ${unasked.length === 1 ? 'choice' : 'choices'} could not be asked, under More details.`,
    items: unasked.map(each => `${UNASKED}${sentence(each)}`),
    full: ['**Not asked**', ...unasked.map(each => `- ${sentence(each)}`)].join('\n'),
  }]), ...(unread !== true ? [] : [{
    kind: 'unread',
    counted: `${UNREAD} at the start, under More details.`,
    items: [UNREAD_LINE],
    full: `**Git at the start**\n- ${UNREAD_LINE}`,
  }])];
}

/** What opens the line on a git that could not be read when the run started, whole or as its count, and that line. */
const UNREAD = 'Git could not be read';
const UNREAD_LINE = `${UNREAD} when this run started: the check of the finished work may not know where the changes begin, and may then ask you what to compare with.`;

/** What opens the line of a choice that could not be asked, and what tells the line that only counts them. */
const UNASKED = 'Not asked: ';
const UNASKED_COUNT = /^\d+ choices? could not be asked, /;

/** The words over the choices gone past, after how many they are, and what tells that line and the one that only counts them. */
const PASSED_WORDS = 'still open, because you went on without choosing:';
const PASSED_HEADING = new RegExp(`^\\d+ choices? ${PASSED_WORDS}$`);
const PASSED_COUNT = /^\d+ choices? you went past (?:is|are) still open, /;

/** One `toldOf` entry as a glance draws it with `shown` items: its count alone at 0, nothing below. */
function toldLines({ heading, counted, items }, shown) {
  if (shown < 0) return [];
  if (shown === 0) return [counted];
  const rest = items.length - shown;
  return [...(heading ? [heading] : []), ...items.slice(0, shown), ...(rest > 0 ? [`(+${rest} more under More details)`] : [])];
}

/**
 * The checkpoint at a glance, as lines: *Done*, *Found* — what the closed step
 * found, its summary (`foundOf`) — *Next*, one line for each of `ways` when
 * there are several, named by its label — *Review*, the risks still open — a
 * stop first, one already gone past only counted (`pastLine`) — how many a later step handles (`laterLine`), how many fixes the
 * run applied and up to three of them, the
 * decisions the run made and the user's own choices counted. An open risk is
 * what the user weighs before going on, so it comes ahead of the fixes and the
 * decisions and outlasts them; a fix changed the work without the user
 * choosing it, so it outlasts what was decided. A trade-off, a follow-up and a
 * settled risk are one focus away, in More details. An open product choice is
 * no risk here; beside a recommended stop each is named on a line of its own.
 *
 * Every item is drawn whole: a risk or a decision cut mid-word reads as a
 * different one. Within `lines` and `budget`, whole items give way from the
 * end to a "(+N more under More details)" count — the decisions first, then
 * the fixes, then the done lines of a change, then the risks down to one. A line of a change that is not done
 * outlasts them, since the person asked for it and is about to go on without it: it loses its reason, then the
 * lines go down to one, then the one risk left gives way to
 * a count, then that last line, and last the choices held for the user's approval, listed after
 * *Review* ahead of everything else, down to one and a count. *Done*, *Found*
 * and *Next* are never cut for `budget`; only when what is left still runs
 * past `cap` — the most a question may hold — is *Found* cut at a sentence end,
 * down to its first sentence and closed by a pointer to More details. The
 * stories to confirm, listed after the held choices, are what going on
 * confirms, so they outlast all of that: only then do they give way from the
 * end, down to one and a count, and last *Done* is cut as *Found* was. *Next*
 * is never cut, nor the line under it saying the full suite is owed to the
 * project's CI.
 *
 * The answers given to open choices (`chosenLines`), after *Review*, are what
 * going on approves. The person's own words in them are cut before a risk is,
 * since they know those; the answers themselves outlast every list, and give
 * way from the end, down to one and a count, only after the stories.
 *
 * The lines approved at an earlier checkpoint while not done (`earlierLines`) stand below the risks and give way
 * whole before the person's own words, a risk or an undone line does; More details holds them.
 *
 * What the checkpoint only tells (`toldOf`), below the open points, gives way right after the fixes, down to its count, and in a full question the count goes too before a risk does. It comes back wherever *Found* can make the room.
 *
 * A line's reply that does not stand (`alsoWords`) is the first thing to go: to a pointer, then altogether.
 *
 * The owed-suite line, the counts of what was gone past, of what a later step handles and of what was settled (`settledLines`) and the count of
 * a change's lines are never
 * given up, and no item gives way to them: the limits grow by their room.
 *
 * How many of the open points not listed are to be settled first or could harm somebody (`firstAmong`) is said last, once all of that is
 * laid out: only *Found* gives up room for it, never its first sentence, and where that is not enough the count
 * stands without it.
 *
 * `least` is set only for the question of an open choice: how many replies
 * that got worse stay whole when the room runs short. That question also says
 * how many of the replies it only counts got worse (`updatedLines`).
 */
function glance(checkpoint, { companion, lines = Infinity, budget = Infinity, cap = Infinity, ways = waysOf(checkpoint), least = null }) {
  const items = decided(checkpoint);
  const held = heldOf(checkpoint);
  const fixes = checkpoint.fixes ?? [];
  const nexts = ways.length > 1
    ? ways.map(option => `Next (${lowered(option.label)}): ${nextText(option.next)}`)
    : [`Next: ${nextText(ways.length === 1 ? ways[0].next : checkpoint.next)}`];
  const risks = pointLines(listedRisks(checkpoint));
  const points = risks.flatMap(line => line.all);
  const past = pastLine(checkpoint);
  const waiting = choicesAfterStop(checkpoint);
  // What a second check looked at and what came of the first run's points: never cut.
  // And what a check left behind: that it ended without its verdict, or what it lists as accepted.
  const checked = [...(checkpoint.check_notes ?? []), ...(checkpoint.second_check?.lines ?? [])];
  const review = reviewText(checkpoint.review, companion);
  const choices = choicesLine(checkpoint);
  const hosted = hostLine(checkpoint);
  const handled = laterLine(checkpoint);
  const settled = settledLines(checkpoint);
  const found = foundOf(checkpoint);
  const stories = storiesOf(checkpoint);
  // The full suite owed to the project's CI, or no tests to run: a line of its own under *Next*, never cut.
  const owed = suiteLine(checkpoint);
  const changes = askedCount(checkpoint);
  const { listed } = askedParts(checkpoint);
  const { news } = newsOf(checkpoint);
  const earlier = earlierOf(checkpoint);
  const told = toldOf(checkpoint);
  const picks = (checkpoint.picks ?? []).length;
  // What was not done comes first, then what a done line says is different now; a done line that says nothing is only counted.
  // Another step's reply beside a done line lists the line, ahead of the other done ones, for as long as that reply is said.
  const repliedAt = level => {
    const [undoneOnes, doneOnes] = [listed.filter(item => item.result !== 'done'), listed.filter(item => item.result === 'done')];
    const besides = level === ALSO.none ? [] : doneOnes.filter(item => item.also);
    return [...undoneOnes, ...besides, ...doneOnes.filter(item => item.reason && !besides.includes(item))];
  };
  const undone = Math.min(listed.filter(item => item.result !== 'done').length, ASKED_CAP);
  const view = { replied: Math.min(repliedAt(ALSO.words).length, ASKED_CAP), reasons: true, news: Math.min(news.length, ASKED_CAP), earlier: Math.min(earlier.length, ASKED_CAP), also: ALSO.words, held: held.length, stories: stories.length, fixes: Math.min(fixes.length, FIXED_CAP), shown: Math.min(items.length, DECIDED_CAP), risks: Math.min(risks.length, RISK_CAP), told: told.map(each => Math.min(each.items.length, TOLD_CAP)), picks, words: Infinity, done: Infinity, found: Infinity, first: false };
  const toSettle = () => marksOf(risks.slice(view.risks).flatMap(line => line.all));
  const unlisted = () => (view.first ? firstAmong({ ...toSettle(), ...(view.first === 'holds' ? { harm: 0 } : {}) }) : '');
  const draw = () => {
    const out = [];
    const replied = repliedAt(view.also);
    if (checkpoint.headline) out.push(`Done: ${sentencesWithin(checkpoint.headline, view.done)}`);
    if (found) out.push(`Found: ${sentencesWithin(found, view.found)}`);
    if (changes) {
      const rest = replied.length - view.replied;
      const why = view.replied > 0 && !view.reasons && replied.slice(0, view.replied).some(item => item.reason);
      const under = rest > 0 ? `+${rest} more${why ? ', and why,' : ''}` : why ? 'why' : '';
      out.push(`${changes}${under ? ` (${under} under More details)` : ''}${view.replied > 0 ? ':' : '.'}`);
      out.push(...replied.slice(0, view.replied).map(item => `- ${clip(lineText(item.text), ASKED_TEXT)}: ${askedResult(view.reasons ? item : { result: item.result }, view.also)}`));
    }
    out.push(...updatedLines(checkpoint, view.news, { sayWorse: least !== null }));
    out.push(...checked);
    out.push(...nexts);
    if (owed) out.push(owed);
    if (review) out.push(`Review: ${review}`);
    out.push(...chosenLines(checkpoint, view.words).slice(0, view.picks));
    if (picks > view.picks) out.push(`(+${picks - view.picks} more ${picks - view.picks === 1 ? 'answer' : 'answers'} under More details)`);
    if (held.length) {
      const rest = held.length - view.held;
      out.push(`${HELD_HEADING}${rest > 0 ? ` (+${rest} more under More details)` : ''}:`);
      out.push(...held.slice(0, view.held).map(heldLine));
    }
    if (stories.length) {
      const rest = stories.length - view.stories;
      out.push(`${STORIES_HEADING}${rest > 0 ? ` (+${rest} more under More details)` : ''}:`);
      out.push(...stories.slice(0, view.stories).map(story => `- ${story}`));
    }
    if (view.risks > 0) {
      const rest = risks.slice(view.risks).reduce((sum, line) => sum + line.points, 0);
      out.push(`Open risks${rest > 0 ? ` (+${rest} more${unlisted()} under More details)` : ''}:`);
      out.push(...risks.slice(0, view.risks).map(line => `- ${line.text}`));
    } else if (risks.length) {
      out.push(`Open risks: ${points.length}${unlisted() || ','} under More details.`);
    }
    if (past) out.push(past);
    if (checkpoint.accepted_line) out.push(checkpoint.accepted_line);
    out.push(...waiting);
    told.forEach((each, index) => out.push(...toldLines(each, view.told[index])));
    if (handled) out.push(handled);
    out.push(...settled);
    if (earlier.length && view.earlier >= 0) out.push(...earlierLines(earlier, view.earlier, view.also));
    if (view.fixes > 0) {
      const rest = fixes.length - view.fixes;
      out.push(`${FIXED_HEADING}: ${fixes.length}${rest > 0 ? ` (+${rest} more under More details)` : ''}`);
      out.push(...fixes.slice(0, view.fixes).map(fix => `- ${fixText(fix)}`));
    } else if (fixes.length) {
      out.push(`${FIXED_HEADING}: ${fixes.length}, under More details.`);
    }
    if (view.shown > 0) {
      const rest = items.length - view.shown;
      out.push(`${decidedHeading(items)}${rest > 0 ? ` (+${rest} more under More details)` : ''}:`);
      out.push(...items.slice(0, view.shown).map(decisionLine));
    } else if (items.length) {
      out.push(`${decidedHeading(items)}: ${items.length} ${items.length === 1 ? 'decision' : 'decisions'}, under More details.`);
    }
    if (choices) out.push(choices);
    if (hosted) out.push(hosted);
    return out;
  };
  let out = draw();
  const size = () => out.join('\n').length;
  // The owed-suite line and the counts of what was gone past and of what a later step handles are added
  // to what the glance holds, never traded for an item of it: the limits grow
  // by the room they take, a line each, short of what the question may hold.
  const added = [...checked, owed, past, checkpoint.accepted_line, handled, ...settled, ...told.map(each => each.counted), changes, news.length ? UPDATED_HEADING : ''].filter(Boolean);
  const most = lines + added.length;
  const room = Math.min(budget + added.reduce((sum, line) => sum + line.length + 1, 0), Math.max(budget, cap));
  const fits = () => out.length <= most && size() <= room;
  // The other reply of a line goes before anything else: with it gone the question is laid out as if the line had none.
  const others = [...listed, ...earlier].some(item => item.also);
  while (!fits() && others && view.also > ALSO.none) {
    view.also--;
    view.replied = Math.min(view.replied, repliedAt(view.also).length);
    out = draw();
  }
  while (!fits() && view.shown > 0) {
    view.shown--;
    out = draw();
  }
  while (!fits() && view.fixes > 0) {
    view.fixes--;
    out = draw();
  }
  for (let index = told.length - 1; index >= 0; index -= 1) {
    while (!fits() && view.told[index] > 0) {
      view.told[index]--;
      out = draw();
    }
  }
  while (!fits() && view.replied > undone) {
    view.replied--;
    out = draw();
  }
  while (!fits() && view.news > (least ?? 0)) {
    view.news--;
    out = draw();
  }
  // Below this checkpoint's own risks and undone lines: down to a count, then gone, before any of those gives way.
  while (!fits() && earlier.length && view.earlier > -1) {
    view.earlier--;
    out = draw();
  }
  // Their counts cost nothing until the question itself is full: then they go before a risk or the person's words do.
  for (let index = told.length - 1; index >= 0 && size() > cap; index -= 1) {
    view.told[index] = -1;
    out = draw();
  }
  for (const max of CHOSEN_WORDS) {
    if (fits() || !picks) break;
    view.words = max;
    out = draw();
  }
  while (!fits() && view.risks > 1) {
    view.risks--;
    out = draw();
  }
  if (!fits() && undone > 0) {
    view.reasons = false;
    out = draw();
  }
  while (!fits() && view.replied > 1) {
    view.replied--;
    out = draw();
  }
  if (!fits() && view.risks > 0) {
    view.risks = 0;
    out = draw();
  }
  if (!fits() && view.replied > 0) {
    view.replied = 0;
    out = draw();
  }
  // Cutting the words did not save the risks, or did with room to spare: they come back as far as they fit.
  if (picks && view.words !== Infinity && fits()) {
    const cut = view.words;
    for (const max of [Infinity, ...CHOSEN_WORDS]) {
      view.words = max;
      out = draw();
      if (max === cut || fits()) break;
    }
  }
  // Giving way did not save the room the other replies left, or left some over: they come back as far as they fit.
  if (others && view.also < ALSO.words && fits()) {
    const cut = view.also;
    for (let level = ALSO.words; level >= cut; level -= 1) {
      view.also = level;
      out = draw();
      if (level === cut || fits()) break;
    }
  }
  // The choices waiting for approval give way last, and never to none: the
  // user continuing approves them, so at least one stays named.
  while (!fits() && view.held > 1) {
    view.held--;
    out = draw();
  }
  // The last resort, for a question the tool would otherwise draw cut:
  // *Found* gives up its later sentences, down to its first; the stories give
  // way to one and a count; then *Done* gives up its later sentences, down to
  // its first. A first sentence is never cut: what still runs past `cap` goes
  // whole, from the end (`fittedQuestion`).
  const floor = text => Math.min(text.length, leadOf(text).length + SENTENCE_CUT.length + 1);
  if (size() > cap && found) {
    view.found = Math.max(floor(found), found.length - (size() - cap));
    out = draw();
  }
  while (size() > cap && view.stories > 1) {
    view.stories--;
    out = draw();
  }
  while (size() > cap && view.picks > 1) {
    view.picks--;
    out = draw();
  }
  if (size() > cap && checkpoint.headline) {
    view.done = Math.max(floor(checkpoint.headline), checkpoint.headline.length - (size() - cap));
    out = draw();
  }
  // A count that went for nothing, or left room to spare, comes back last, once *Found* is as short as it gets:
  // for it *Found* gives up what more it must, still never its first sentence.
  told.forEach((_, index) => {
    if (view.told[index] >= 0) return;
    const before = view.found;
    view.told[index] = 0;
    out = draw();
    if (!fits() && found) {
      view.found = Math.max(floor(found), sentencesWithin(found, before).length - (size() - cap));
      out = draw();
    }
    if (fits()) return;
    view.told[index] = -1;
    view.found = before;
    out = draw();
  });
  const [before, without] = [view.found, out];
  // In a full question the count that says what is to be settled first outlasts the one of what could harm somebody.
  for (const first of ['all', 'holds']) {
    view.first = first;
    if (unlisted() === '') continue;
    view.found = before;
    out = draw();
    if (size() > cap && found) {
      view.found = Math.max(floor(found), sentencesWithin(found, before).length - (size() - cap));
      out = draw();
    }
    if (size() <= cap) return out;
  }
  return without;
}

/**
 * The continue options walked on their own answers — those that set the gate's
 * values — each of which names where it leads when there are several, in the
 * order the pickers list them: a *Next* line for the skip path read first while
 * the recommended continue was listed first.
 */
function waysOf(checkpoint) {
  return ordered(checkpoint).filter(option => option.effect === 'continue' && option.next !== undefined);
}

/** The option the checkpoint recommends. */
function recommendedOption(checkpoint) {
  return checkpoint.options.find(option => option.recommended) ?? null;
}

/** The reason Stop is recommended, or ''. */
function stopReason(checkpoint) {
  const stop = checkpoint.risks?.stop ?? [];
  return stop.length ? stop[0].risk : '';
}

/**
 * A kept file as a person reads it: from the project root, so it can be opened
 * as printed. `keeps` itself stays relative to the run, the spelling the driven
 * request carries, which reads `../../…` for a file adopted from a sub-run.
 */
function keptPath(checkpoint, keep) {
  const shown = path.relative(projectRootOf(checkpoint.run.dir), path.resolve(checkpoint.run.dir, keep));
  return `${shown.split(path.sep).join('/')}${keep.endsWith('/') ? '/' : ''}`;
}

/**
 * What choosing stop does, as the sentences of its description: why, when it
 * is recommended; what it ends; what stays; how many later phases do not run,
 * counted and never named.
 */
function stopSentences(checkpoint, option) {
  const out = [];
  const why = option.recommended ? stopReason(checkpoint) : '';
  if (why) out.push(`Why stop: ${sentenceOf(why)}`);
  // The gate brief's own line: under a parent run it names the parent the stop also ends.
  out.push(sentenceOf(option.consequence ?? 'Ends the run here.'));
  const kept = (option.keeps ?? []).map(keep => keptPath(checkpoint, keep));
  if (checkpoint.run?.dashboard) kept.push('the dashboard');
  if (kept.length) out.push(`Kept: ${andList(kept)}.`);
  const notRun = option.not_run;
  const unrun = Math.max(Number.isInteger(notRun?.remaining) ? notRun.remaining : 0, notRun?.next ? 1 : 0);
  if (unrun > 0) out.push(`Not run: ${unrun} later ${unrun === 1 ? 'phase' : 'phases'}.`);
  return out;
}

/** How often a gate has been asked again, said as a count of what happened. */
function revisedSoFar(revision) {
  const done = (revision?.n ?? 1) - 1;
  if (done < 1) return '';
  return ` Asked again ${done === 1 ? 'once' : `${done} times`} so far at this checkpoint.`;
}

/** What a revise leads to, its outcome, and how often this checkpoint has been asked again. */
function rerunsLine(option) {
  return `${option.outcome ?? OUTCOMES.revise}${revisedSoFar(option.revision)}`;
}

/**
 * The question a revise asks next, before anything is written: what should
 * change, with what the answer leads to and how often this checkpoint has
 * sent the run back, so the user deciding on a note knows what it costs. The suggestions
 * are offered, never recommended and never pre-chosen: a user who came to type
 * a note should not have to untick one first. Where options carry a
 * description, the label is the short form and the description the rest;
 * where they carry only a title, the title is the note whole.
 *
 * A picker lists two options at the least, so with fewer suggestions the
 * question has none and asks for the note typed, naming the one suggestion
 * there is so it can be sent with a word.
 */
function noteQuestion(option, profile) {
  const suggestions = option.suggestions ?? [];
  if (suggestions.length < PICKER_MIN) {
    const ask = suggestions.length
      ? `The run suggests: ${suggestions[0].note.replace(/\.$/, '')}. Type "yes" to send it, or type your own change.`
      : 'Type the change.';
    return { header: 'Revise', question: `What should change? ${rerunsLine(option)} ${ask}`, multi_select: false, options: [] };
  }
  return {
    header: 'Revise',
    question: `What should change? ${rerunsLine(option)}`,
    multi_select: true,
    options: suggestions.map(each => (profile === 'rich'
      ? { label: each.label, description: each.description }
      : { label: each.note })),
  };
}

// ---------------------------------------------------------------------------
// more details: the full brief
// ---------------------------------------------------------------------------

/**
 * The full brief, risks included: the *Done* sentence; the choices held for
 * the user's approval, each with its class and why; the stories to confirm,
 * ahead of the summaries; each closed node's
 * summary under its title; every fix the run applied; every decision with who
 * settled it; the user's choices; risks grouped as Open (a stop first),
 * Trade-offs accepted and Follow-ups; every file to review with what it
 * holds; where the run goes, with the reason a recommended continue
 * gave; and why a project has no tests to run. Markdown, blocks apart by a blank line, never clipped: it is printed
 * whole when More details is chosen.
 */
export function moreDetails(checkpoint) {
  return detailBlocks(checkpoint).map(block => block.text).join('\n\n');
}

/** The result words a reader sees, by a reply's `result`. */
const ASKED_WORDS = { done: 'done', partly: 'partly done', not_done: 'not done' };

/** How much is said of the reply a line has beside the one that stands (`also`): its words, where to read them, or nothing. */
const ALSO = { words: 2, pointer: 1, none: 0 };

/** The other reply on record to a line, in words that never call the line done now. */
function alsoWords({ result, reason, run_again: again }) {
  if (!again) return `A later step said ${ASKED_WORDS[result]}${reason ? ` — ${reason}` : '.'}`;
  const said = { done: 'called it done', partly: 'left it partly done', not_done: 'said it was not done' }[result];
  return `A later step ${said} before it ran again, and has said nothing newer since.${reason ? ` It said: ${reason}` : ''}`;
}

/** What a line says of its result, `base`, and after it as much of its other reply as `level` (`ALSO`) allows. */
function withAlso(base, { also }, level) {
  if (!also || level === ALSO.none) return base;
  if (level === ALSO.pointer) return `${base} (more under More details)`;
  return `${base}${/[.!?…]$/.test(base) ? '' : '.'} ${alsoWords(also)}`;
}

/** What became of one line of a change, with the reason the step gave; a line with no reply says so. */
function askedResult(item, level = ALSO.words) {
  const { result, reason } = item;
  return withAlso(`${ASKED_WORDS[result] ?? 'the step did not say'}${reason ? ` — ${reason}` : ''}`, item, level);
}

/** What a line's reply became and what the person read before: `now done (was partly done) — <reason>`. */
function updatedResult({ result, reason, before }) {
  return `now ${ASKED_WORDS[result]} (${Object.hasOwn(ASKED_WORDS, before) ? `was ${ASKED_WORDS[before]}` : 'the step had not said'})${reason ? ` — ${reason}` : ''}`;
}

/** A line of a person's change as it stands in a list before a result: without the bullet they typed and the full stop it closes on. */
function lineText(text) {
  return String(text).replace(/^[-*•]\s+/, '').replace(/(?<!\.)\.$/, '');
}

/** The lines approved earlier while not done, those still unfinished first. */
function earlierOf({ asked_earlier: lines }) {
  const all = Array.isArray(lines) ? lines : [];
  return [...all.filter(item => item.result !== 'done'), ...all.filter(item => item.result === 'done')];
}

/**
 * What became of a line since it was approved while not done. With no result
 * the words claim no more than that nobody said it is done, and not even that
 * where another reply is on record, however little of it is said: a step may
 * have called the line done before it ran again.
 */
function earlierResult(item, level = ALSO.words) {
  const { before, result, reason, also } = item;
  if (Object.hasOwn(ASKED_WORDS, result)) return withAlso(`${result === before ? 'still' : 'now'} ${ASKED_WORDS[result]}${reason ? ` — ${reason}` : ''}`, item, level);
  return withAlso(`was left ${ASKED_WORDS[before]}${!also ? ', and no later step has said it is done' : ''}`, item, level);
}

/** Those lines as a question's: the heading with a count of the rest, then the first `shown`, or the count alone. */
function earlierLines(lines, shown, level) {
  const rest = lines.length - shown;
  if (shown < 1) return [`${EARLIER_HEADING}: ${rest}, under More details.`];
  return [
    `${EARLIER_HEADING}${rest > 0 ? ` (+${rest} more under More details)` : ''}:`,
    ...lines.slice(0, shown).map(item => `- ${clip(lineText(item.text), ASKED_TEXT)}: ${earlierResult(item, level)}`),
  ];
}

/** Such a line as one sentence of its own, for whoever shows it once no checkpoint is left to say it. */
export function earlierWords(item) {
  const became = `${Object.hasOwn(ASKED_WORDS, item.result) ? 'is ' : ''}${earlierResult(item)}`;
  return `The change "${lineText(item.text)}" ${became}${/[.!?]$/.test(became) ? '' : '.'}`;
}

/** That sentence for the wrap-up of a run asked in the terminal: where it goes and the words. */
export function earlierSentence(item) {
  return `say under ${item.result === 'done' ? 'Done' : 'Follow-ups'}, in these words: ${earlierWords(item).replace(/^The/, 'the')}`;
}

/** Whether a changed reply says less is done than the one before it. */
function gotWorse({ result, before }) {
  const order = Object.keys(ASKED_WORDS);
  return order.includes(before) && order.indexOf(result) > order.indexOf(before);
}

/**
 * `asked` in its two parts: the lines `listed` as asked, and those `updated`
 * since the person read their reply, which carry `before` and come last. The
 * lines past the limit are the last ones too, so they count with the updated
 * ones when any is listed.
 */
function askedParts({ asked, asked_more: more = 0 }) {
  const all = Array.isArray(asked) ? asked : [];
  const updated = all.filter(item => Object.hasOwn(item, 'before'));
  const listed = all.filter(item => !Object.hasOwn(item, 'before'));
  return { listed, updated, listedMore: updated.length ? 0 : more, updatedMore: updated.length ? more : 0 };
}

/** The updated replies in the order a question lists them, the ones that got worse first, since the person must not miss those, and how many did. */
function newsOf(checkpoint) {
  const { updated, updatedMore } = askedParts(checkpoint);
  const worse = updated.filter(gotWorse);
  return { news: [...worse, ...updated.filter(item => !gotWorse(item))], worse: worse.length, updatedMore };
}

/**
 * The updated replies as a question's lines: the heading, with a count of
 * those not `shown`, then the first `shown` of them, or the count alone; none
 * when no reply was updated. With `sayWorse` the count says how many of the
 * replies it stands for got worse.
 */
function updatedLines(checkpoint, shown, { sayWorse = false } = {}) {
  const { news, worse, updatedMore } = newsOf(checkpoint);
  if (!news.length) return [];
  const rest = news.length + updatedMore - shown;
  const hidden = sayWorse ? Math.max(0, worse - shown) : 0;
  if (shown < 1) return [`${UPDATED_HEADING}: ${rest}, ${hidden ? `${hidden} worse, ` : ''}under More details.`];
  return [
    `${UPDATED_HEADING}${rest > 0 ? ` (+${rest} more${hidden ? `, ${hidden} worse,` : ''} under More details)` : ''}:`,
    ...news.slice(0, shown).map(item => `- ${clip(lineText(item.text), ASKED_TEXT)}: ${updatedResult(item)}`),
  ];
}

/** How many lines of a change that are not done `lines` list, or how many there are without it. */
function undoneIn({ asked }, lines = null) {
  const undone = (Array.isArray(asked) ? asked : []).filter(item => item.result !== 'done');
  return lines === null ? undone.length : undone.filter(item => lines.some(line => line.startsWith(`- ${clip(lineText(item.text), ASKED_TEXT)}: `))).length;
}

/** `You asked for 3 changes: 2 done, 1 not done`, or '' when no change was asked for. */
function askedCount(checkpoint) {
  const { listed: asked, listedMore: more } = askedParts(checkpoint);
  if (!asked.length) return '';
  const total = asked.length + more;
  const count = result => asked.filter(item => item.result === result).length;
  const parts = Object.entries(ASKED_WORDS).map(([result, words]) => [count(result), words]);
  parts.push([asked.filter(item => !Object.hasOwn(ASKED_WORDS, item.result)).length, 'without a reply'], [more, 'not listed']);
  return `${ASKED_HEADING} ${total} ${total === 1 ? 'change' : 'changes'}: ${parts.filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`).join(', ')}`;
}

/** The order the other blocks give way in when the room runs short; the closed steps' summaries go oldest first. */
const DETAILS_GIVE_WAY = ['left_out', 'gone', 'unmatched', 'no_tests', 'settled', 'followup', 'tradeoff', 'later', 'hosted', 'decided', 'fixed', 'earlier', 'choices', 'closed'];

/**
 * What goes last, whole and in this order, from a details question everything above left too long, whatever the first
 * asking showed: the counts and lists nothing waits on, what the check says of itself, the files, then what going on
 * approves, and the open risks after all of it.
 */
const DETAILS_LAST = [...['left_out', 'gone', 'unmatched', 'no_tests', 'settled', 'followup', 'tradeoff', 'later', 'hosted', 'decided', 'fixed', 'choices'],
  'passed', 'unasked', 'unread', 'earlier', 'updated', 'closed', 'second', 'files', 'check_notes', 'picked', 'stories', 'held', 'asked', 'open'];

/** How the file line names a block whose own first words are no name. */
const DETAILS_NAMED = { check_notes: 'Notes on the check', second: 'What the second check looked at' };

/** The kept blocks whose items give way from their end, in this order, when the room is still short. */
const DETAILS_TRIMMED = ['earlier', 'open', 'asked', 'updated', 'stories', 'held', 'picked'];

/** The blocks of what a checkpoint only tells (`toldOf`): they give way before any that are trimmed. */
const DETAILS_TOLD = ['passed', 'unasked', 'unread'];

/**
 * The line a details question closes on, above its ask, when the write-up did
 * not fit: the file to open, then what it holds that the question left out.
 * Worded as where the rest is, not as something missing, so a session passing
 * the question on has no gap to fill: `what` is `brief` at a gate and
 * `write-up` at a decision area.
 */
export function restLine(what, file, gave) {
  return `The rest of the ${what} is in ${file}: ${gave.join(', ')}.`;
}

/**
 * What the first asking of a gate showed, read from its question: per detail
 * block kind, the lines it drew and how many items it listed. The *Found*
 * line stands for the closed step whose headline is the *Done* sentence
 * (`foundOf`), keyed `found`; *Review* for the `files` block; the *Done*
 * line, keyed `done`, is the least the details question's *Done* may show.
 * *Next* is left out: the details question never drops it.
 */
function shownAtFirst(question) {
  const heads = [
    ['done', line => line.startsWith('Done: ')],
    ['found', line => line.startsWith('Found: ')],
    ['files', line => line.startsWith('Review: ')],
    ['asked', line => line.startsWith(ASKED_HEADING)],
    ['updated', line => line.startsWith(UPDATED_HEADING)],
    ['earlier', line => line.startsWith(EARLIER_HEADING)],
    ['held', line => line.startsWith(HELD_HEADING)],
    ['stories', line => line.startsWith(STORIES_HEADING)],
    ['open', line => line.startsWith('Open risks')],
    ['passed', line => PASSED_HEADING.test(line) || PASSED_COUNT.test(line)],
    ['unasked', line => UNASKED_COUNT.test(line)],
    ['unread', line => line.startsWith(UNREAD)],
    ['later', line => line.endsWith(`${LATER_HEADING.toLowerCase()}, under More details.`)],
    ['fixed', line => line.startsWith(FIXED_HEADING)],
    ['decided', line => line.startsWith('Decided by ') || line.startsWith('Taken by default')],
    ['choices', line => line.startsWith('You made ')],
    ['hosted', line => line.startsWith('Answered by the host:')],
  ];
  const shown = new Map();
  let current = null;
  for (const line of String(question ?? '').split('\n')) {
    if (line.startsWith('- ') && current) {
      current.lines.push(line);
      current.items += 1;
      continue;
    }
    if (line.startsWith(UNASKED)) {
      current = shown.get('unasked') ?? { lines: [], items: 0 };
      current.lines.push(line);
      current.items += 1;
      shown.set('unasked', current);
      continue;
    }
    if (current !== null && DETAILS_TOLD.some(kind => current === shown.get(kind)) && /^\(\+\d+ more /.test(line)) {
      current.lines.push(line);
      continue;
    }
    // Each answer is a line of its own, with no heading; a count of the rest may follow.
    if (line.startsWith(CHOSE) || (current !== null && current === shown.get('picked') && /^\(\+\d+ more answers? /.test(line))) {
      current = shown.get('picked') ?? { lines: [], items: 0 };
      current.lines.push(line);
      if (line.startsWith(CHOSE)) current.items += 1;
      shown.set('picked', current);
      continue;
    }
    const kind = heads.find(([, test]) => test(line))?.[0];
    current = kind ? { lines: [line], items: 0 } : null;
    if (kind) shown.set(kind, current);
  }
  return shown;
}

/**
 * The gate asked again with the full brief in its question, for the tool with
 * descriptions: `{question, options, dropped}`. More details, or a typed
 * "details", asks for the text the question did not show, and text written
 * before a question is not always drawn before it — so the brief goes into the
 * question itself, as plain text, then the gate's ask (`picker`'s last line,
 * the typed-details sentence dropped), within `QUESTION_MAX`.
 *
 * It never shows less than the first asking, `picker`'s question: a block
 * that asking showed (`shownAtFirst`) never gives way, and a trimmed one keeps
 * at least the items it listed. When the brief does not fit, the reason the
 * recommended option was marked goes first, unnamed, when that option's
 * description already carries it; then the blocks the
 * first asking did not show give way whole in `DETAILS_GIVE_WAY`'s order; then
 * the last items of the open risks, the stories and the held choices; *Done*
 * is cut at a sentence only after that, never below the *Done* the first
 * asking showed. Should it still run past the limit, a
 * block the first asking showed, *Files* last, is drawn as that asking drew
 * it, which fitted, each "under More details" it carried pointing to the file
 * line instead, wherever that saves room. Only then, and only when it brings
 * the question within the limit, is *Done* cut below what the first asking
 * showed. One line (`restLine`) names `briefPath`,
 * the file the caller writes the whole brief to, and what gave way; `dropped` lists
 * it, empty when everything fit. The options are `picker`'s, More details
 * left out: the details are what is on screen.
 *
 * In the question of an open choice the updated replies that do not all fit
 * are drawn as its first asking draws them (`updatedLines`), worse first and
 * counted, and fewer than it listed when only that brings it within the limit:
 * the first asking has no *Next* line to make room for.
 *
 * With answers to list (`chosenLines`), what the first asking said in full is
 * the one thing that may go: the counted choices are drawn as it drew them,
 * then *Found* goes whole, so that every answer and the risks have room. The
 * person's own words are cut next; only past the last resort are the last
 * answers counted. What room that leaves is given back (`giveBack`).
 *
 * What is still too long then loses whole blocks in `DETAILS_LAST`'s order, each named in the file line, and
 * `cutTo` cuts what no block can give.
 *
 * *Next* goes in that last cut alone. Only when no open risk would be left to read does it lose
 * the steps each way skips, and only where the first asking listed them.
 */
export function detailsPicker(checkpoint, picker, briefPath) {
  const drawn = drawDetails(checkpoint, picker, briefPath);
  if (checkpoint.base_unread !== true) return drawn;
  // The first asking said it already, so here it costs no other line its place: then the line naming the file names it.
  const without = drawDetails({ ...checkpoint, base_unread: false }, picker, briefPath);
  const lines = without.question.split('\n');
  const at = lines.findIndex(line => line.startsWith(`The rest of the brief is in ${briefPath}: `));
  if (lines.every((line, index) => index === at || drawn.question.includes(line))) return drawn;
  const dropped = ['Git at the start', ...without.dropped];
  if (at > -1) lines[at] = restLine('brief', briefPath, dropped);
  const question = lines.join('\n');
  if (at > -1 && question.length <= QUESTION_MAX) return { ...without, question, dropped };
  // With no room even for its name, the file alone holds it; where no line names a file it stays, unless a risk, an answer or a line of a change goes for it.
  const kept = [...openRisks(checkpoint).map(risk => risk.risk), ...(checkpoint.asked ?? []).map(item => lineText(item.text)), ...(checkpoint.picks ?? []).map(pick => pick.question),
    ...storiesOf(checkpoint), ...heldOf(checkpoint).map(item => item.decision)].map(text => unmarked(text).slice(1));
  return at > -1 || kept.some(text => without.question.includes(text) && !drawn.question.includes(text)) ? { ...without, dropped } : drawn;
}

/** The details question as `detailsPicker` words it, everything the checkpoint tells taken alike. */
function drawDetails(checkpoint, picker, briefPath) {
  const plain = text => unmarked(text)
    .replace(/^\*\*([^*\n]+)\*\*\n(?!- )/, '$1: ')
    .replace(/^\*\*([^*\n]+)\*\*/, '$1:');
  const first = shownAtFirst(picker.question);
  const lead = first.has('found') ? (checkpoint.closed ?? []).find(each => each.headline === checkpoint.headline)?.node : undefined;
  const keyOf = block => (block.kind === 'closed' ? (lead !== undefined && block.node === lead ? 'found' : null) : block.kind);
  // A closed step's block is named by its title as its summary: "Verification summary".
  const nameOf = (kind, line) => DETAILS_NAMED[kind] ?? `${line.slice(0, line.indexOf(':'))}${kind === 'closed' ? ' summary' : ''}`;
  const blocksAt = level => detailBlocks(checkpoint, level).map(block => {
    const lines = plain(block.text).split('\n').map(line => (level === ALSO.pointer ? pointedAtFile(line) : line));
    return { ...block, lines, full: [...lines], name: nameOf(block.kind, lines[0]), shown: first.get(keyOf(block)) ?? null, cut: 0, gone: false, asFirst: false };
  });
  let blocks = blocksAt(ALSO.words);
  // Whether the line naming the file says it holds the other replies this question left out.
  let alsoInFile = false;
  // A question with more than one closing line names them (`closing`, `choicePicker`).
  const closing = (picker.closing ?? picker.question.split('\n').at(-1)).replace(DETAILS_TYPED, '').replace(/ {2,}/g, ' ').trim();
  const options = picker.options.filter(option => !option.details);
  // Set as the very last resort: the line naming the file is said in its shortest form, the file as *Review* spells one.
  let briefly = false;
  let told = [];
  // Set once the names of what gave way no longer fit: only what the checkpoint tells is named, and the items cut from the rest.
  let namesTold = false;
  // Whether the count of the risks cut says how many of them are to be settled first.
  let sayFirst = false;
  const cutOf = block => {
    return `${block.name} (${block.cut} more${sayFirst && block.marked ? markedAmong(marksOf(block.marked.slice(block.lines.length - 1))) : ''})`;
  };
  const nameLost = block => {
    if (block.gone) return block.kind === 'open' ? 'Open risks' : block.name;
    if (block.asFirst) return `${block.name} in full`;
    return block.kind === 'done' ? 'the rest of Done' : cutOf(block);
  };
  // What waits on the person is named before anything else that is missing, however short the line is said.
  const waits = block => ['open', 'held'].includes(block.kind);
  const lost = () => blocks.filter(block => block.gone || block.cut || block.asFirst);
  const waiting = () => lost().filter(waits).sort((a, b) => b.kind.localeCompare(a.kind)).map(nameLost);
  const named = () => (namesTold ? [
    ...waiting(),
    ...blocks.filter(block => block.gone && DETAILS_TOLD.includes(block.kind)).map(block => block.name),
    ...blocks.filter(block => block.cut && !waits(block) && DETAILS_TRIMMED.includes(block.kind)).map(cutOf),
    'and everything else the steps recorded',
  ] : [...waiting(), ...lost().filter(block => !waits(block)).map(nameLost), ...(alsoInFile ? ['what else later steps said of a change'] : [])]);
  const textOf = () => {
    const lines = blocks.filter(block => !block.gone).flatMap(block => block.lines);
    const gave = named();
    if (briefly) lines.push(`The rest is in ${briefPath.split('/').slice(-2).join('/')}: ${[...waiting(), ...told.map(block => block.name)].join(', ')} and more.`);
    else if (gave.length) lines.push(restLine('brief', briefPath, gave));
    return [...lines, closing].join('\n');
  };
  const over = () => textOf().length > QUESTION_MAX;
  // A line's other reply goes before anything else: to a pointer, then altogether, from what the first asking drew too.
  const others = [...(checkpoint.asked ?? []), ...(checkpoint.asked_earlier ?? [])].some(item => item.also);
  let alsoLost = false;
  if (over() && others) {
    blocks = blocksAt(ALSO.pointer);
    alsoInFile = true;
    if (over()) {
      const bare = withoutAlso(unmarkedAll(checkpoint));
      for (const each of first.values()) each.lines = each.lines.map(bare);
      blocks = blocksAt(ALSO.none);
      alsoInFile = false;
      alsoLost = true;
    }
  }
  // The reason the recommended option was marked goes first, and unnamed,
  // when that option's description on screen already carries it.
  const next = blocks.find(block => block.kind === 'next');
  const reasonAt = next ? next.lines.findIndex(line => line.startsWith('Recommended (')) : -1;
  if (over() && reasonAt > -1) {
    const reason = next.lines[reasonAt].slice(next.lines[reasonAt].indexOf('): ') + 3);
    if (options.some(option => String(option.description ?? '').includes(reason))) next.lines.splice(reasonAt, 1);
  }
  for (const block of DETAILS_GIVE_WAY.flatMap(kind => blocks.filter(each => each.kind === kind && !each.shown))) {
    if (!over()) break;
    block.gone = true;
  }
  // What the checkpoint only tells gives way before a risk, an answer or a line of a change, also where the first
  // asking listed it: its last items first, then all but its count.
  told = blocks.filter(block => DETAILS_TOLD.includes(block.kind));
  for (const block of [...told].reverse()) {
    while (over() && block.lines.length > 2) {
      block.lines.pop();
      block.cut += 1;
    }
    if (over()) Object.assign(block, { lines: [pointedAtFile(toldOf(checkpoint).find(each => each.kind === block.kind).counted)], cut: 0, asFirst: true });
  }
  // What the first asking said in full makes room for the answers and the risks: the choices counted beside the answers listed, then *Found*.
  const picked = blocks.find(block => block.kind === 'picked');
  if (picked) {
    const counted = blocks.find(block => block.kind === 'choices' && block.shown);
    if (over() && counted) Object.assign(counted, { lines: counted.shown.lines.map(pointedAtFile), asFirst: true });
    const found = blocks.find(block => keyOf(block) === 'found' && block.shown);
    if (over() && found) found.gone = true;
  }
  const replies = picker.choice ? blocks.find(block => block.kind === 'updated') : undefined;
  const drawReplies = shown => Object.assign(replies, { lines: updatedLines(unmarkedAll(checkpoint), shown, { sayWorse: true }).map(pointedAtFile), cut: 0, asFirst: true });
  for (const block of DETAILS_TRIMMED.flatMap(kind => blocks.filter(each => each.kind === kind))) {
    if (block === replies) {
      for (let shown = newsOf(checkpoint).news.length - 1; over() && shown >= Math.max(1, block.shown?.items ?? 0); shown -= 1) drawReplies(shown);
      continue;
    }
    // Each keeps its heading and its first item, and every item the first asking listed.
    // A point the same fix settles stands right below the one the first asking named, and is no item of that asking.
    const least = block.heads && block.shown?.items ? 1 + block.heads[Math.min(block.shown.items, block.heads.length) - 1] : 2 + Math.max(0, (block.shown?.items ?? 0) - 1);
    // The done lines of a change go before one that is not done, wherever the person wrote it.
    const done = block.kind === 'asked' ? askedParts(checkpoint).listed.map(item => item.result === 'done') : [];
    while (over() && block.lines.length > least) {
      // A count of the lines past the limit stands after them all, and goes first.
      const whole = done.length === block.lines.length - 1;
      const at = whole ? done.lastIndexOf(true) : -1;
      if (whole) done.splice(at, 1);
      block.lines.splice(at > -1 ? at + 1 : -1, 1);
      block.cut += 1;
    }
  }
  // The person's own words go before *Done* or a risk does, never the question or a detail the document added.
  const listed = !picked ? 0 : picked.lines.length - 1;
  const drawPicked = (max, count) => {
    const rest = checkpoint.picks.length - count;
    Object.assign(picked, {
      lines: [...chosenLines(unmarkedAll(checkpoint), max).slice(0, count), ...(rest > 0 ? [`(+${rest} more ${rest === 1 ? 'answer' : 'answers'} in the file below)`] : [])],
      cut: 0, asFirst: true,
    });
  };
  for (const max of CHOSEN_WORDS) {
    if (!over() || !picked) break;
    drawPicked(max, listed);
  }
  // A Done longer than the room left is cut at a sentence end, never below
  // the Done the first asking showed.
  const done = blocks.find(block => block.kind === 'done');
  if (over() && done) {
    const full = done.lines.join(' ').slice(6);
    const least = (done.shown?.lines[0] ?? 'Done: ').slice(6).replace(SENTENCE_CUT, '').trimEnd();
    const room = Math.max(0, full.length - (textOf().length - QUESTION_MAX));
    const kept = room < least.length ? least : sentencesWithin(full, room).replace(SENTENCE_CUT, '').trimEnd();
    if (kept.length < full.length) {
      done.cut = 1;
      done.lines = [`Done: ${kept}`];
    }
  }
  // The last resort: a block the first asking showed, as it showed it, its
  // pointers to More details turned to the file line, which this question is
  // — only where that saves room, as naming it in that line costs some.
  // Risks the first asking only counted are news here, so they go last.
  const lastly = blocks.some(block => block.kind === 'open' && block.shown?.items === 0) ? ['open'] : [];
  // Risks as long as the question leave no room for the count either: the line naming the file says it is there.
  if (over() && told.length) {
    for (const block of told) block.gone = true;
    if (over()) namesTold = true;
    const found = blocks.find(block => keyOf(block) === 'found');
    if (over() && found) found.gone = true;
  }
  for (const block of [...DETAILS_GIVE_WAY, ...DETAILS_TRIMMED.filter(kind => !lastly.includes(kind)), 'files', ...lastly].flatMap(kind => blocks.filter(each => each.kind === kind && each.shown && !each.asFirst))) {
    if (!over()) break;
    const before = { lines: block.lines, cut: block.cut, size: textOf().length };
    block.lines = block.shown.lines.map(pointedAtFile);
    block.cut = 0;
    block.asFirst = true;
    if (textOf().length >= before.size) Object.assign(block, { lines: before.lines, cut: before.cut, asFirst: false });
  }
  // The file line takes room the first asking had for the last answers.
  for (let count = listed - 1; over() && count >= 1; count -= 1) drawPicked(CHOSEN_WORDS.at(-1), count);
  for (let shown = (replies?.shown?.items ?? 0) - 1; over() && shown >= 0; shown -= 1) drawReplies(shown);
  // Only a question still past the limit cuts Done below what the first
  // asking showed, and only when that brings it within the limit: a cut that
  // leaves it past the limit would lose Done for nothing.
  if (over() && done) {
    const before = { lines: done.lines, cut: done.cut };
    const text = done.lines.join(' ').slice(6);
    done.cut = 1;
    done.lines = [`Done: ${sentencesWithin(text, Math.max(0, text.length - (textOf().length - QUESTION_MAX))).replace(SENTENCE_CUT, '').trimEnd()}`];
    if (over()) Object.assign(done, before);
  }
  // What the checkpoint only tells never costs the question its limit.
  if (over() && told.length) {
    briefly = true;
    for (const block of blocks.filter(each => each.kind === 'files')) if (over()) block.gone = true;
  }
  const last = [];
  for (const block of DETAILS_LAST.flatMap(kind => blocks.filter(each => each.kind === kind && !each.gone))) {
    if (!over()) break;
    block.gone = true;
    last.push(block);
  }
  // A long one that went after them may have left room for some of these, and for the first sentences of a step's summary.
  for (const block of over() ? [] : last.reverse()) {
    if (fitsWith([block], () => { block.gone = false; }) || block.kind !== 'closed') continue;
    const room = QUESTION_MAX - textOf().length - SENTENCE_CUT.length;
    const text = block.lines.join(' ');
    if (room > sentenceEnds(text)[0]) fitsWith([block], () => Object.assign(block, { gone: false, asFirst: true, lines: [pointedAtFile(sentencesWithin(text, room))] }));
  }
  if (!over()) giveBack();
  // How many of the risks cut are to be settled first, where that costs nothing its place.
  if (!over()) {
    sayFirst = true;
    if (over()) sayFirst = false;
  }
  // Said to be in the file only where that costs nothing else its place.
  if (alsoLost && !over()) {
    alsoInFile = true;
    if (over()) alsoInFile = false;
  }
  const question = over() ? cutTo(blocks.filter(block => !block.gone).flatMap(block => block.lines).join('\n'), closing, restLine('brief', briefPath, [...waiting(), 'everything else'])) : textOf();
  return { question, options, dropped: named() };

  /** Whether `change`, tried on `each` of the blocks, keeps the question within the limit; it is undone when not. */
  function fitsWith(each, change) {
    const before = each.map(block => ({ ...block }));
    change();
    if (!over()) return true;
    each.forEach((block, index) => Object.assign(block, before[index]));
    return false;
  }

  /**
   * The room the cuts left over, given back: first to the open risks, for whose
   * first one *Next* loses the steps it skips and then the files go, since the
   * first asking named both; then to the counts of what the checkpoint only tells; then to the person's own words; then to *Found*.
   */
  function giveBack() {
    const risks = blocks.find(block => block.kind === 'open');
    const files = blocks.find(block => block.kind === 'files' && block.shown);
    // The steps a way skips may go only where the first asking listed them: that is where the person learned what each option leads to.
    const skips = line => line.startsWith('Next') && SKIPPED_STEPS.test(line);
    const asked = picker.question.split('\n');
    const short = next?.lines.some(skips) && next.lines.filter(line => line.startsWith('Next')).every(line => asked.includes(line));
    const shorten = () => Object.assign(next, { name: 'Next', lines: next.lines.map(line => (skips(line) ? line.replace(SKIPPED_STEPS, '') : line)), asFirst: true });
    const listedNow = risks ? risks.lines.filter(line => line.startsWith('- ')).length : 0;
    const alone = (more, first = '') => `Open risks (+${more} more${first} in the file below):`;
    const drawRisks = count => Object.assign(risks, { lines: risks.full.slice(0, 1 + count), cut: risks.full.length - 1 - count, asFirst: false });
    for (let count = risks ? risks.full.length - 1 : 0; count > listedNow; count -= 1) {
      if (fitsWith([risks], () => drawRisks(count))) break;
      // The last try is one risk alone, without what would change it, then with *Next* shortened, then also without the files.
      if (count > 1) continue;
      const more = risks.full.length - 2;
      const bare = () => Object.assign(risks, { lines: [more > 0 ? alone(more) : risks.full[0], risks.full[1].replace(/ → .*$/, '')], cut: 0, asFirst: true });
      if (fitsWith([risks], bare)) continue;
      const tries = [
        ...(short ? [[[risks, next], () => { bare(); shorten(); }]] : []),
        ...(files ? [[[risks, files], () => { bare(); files.gone = true; }]] : []),
        ...(short && files ? [[[risks, next, files], () => { bare(); shorten(); files.gone = true; }]] : []),
      ];
      tries.some(([each, change]) => fitsWith(each, change));
    }
    if (risks && risks.lines[0] === alone(risks.full.length - 2)) {
      fitsWith([risks], () => { risks.lines = [alone(risks.full.length - 2, firstAmong(marksOf(risks.marked.slice(1)))), ...risks.lines.slice(1)]; });
    }
    // The count of what the checkpoint only tells stands before *Found*, which the first asking said: as that drew it, or gone.
    const write = blocks.find(block => keyOf(block) === 'found' && block.shown && !block.gone);
    for (const block of told.filter(each => each.gone)) {
      const back = () => { block.gone = false; };
      if (fitsWith([block], back) || !write) continue;
      if (fitsWith([block, write], () => { back(); Object.assign(write, { lines: write.shown.lines.map(pointedAtFile), cut: 0, asFirst: true }); })) continue;
      fitsWith([block, write], () => { back(); write.gone = true; });
    }
    if (!picked) return;
    const all = checkpoint.picks.length;
    if (picked.asFirst && picked.lines.filter(line => line.startsWith(CHOSE)).length === all
      && !fitsWith([picked], () => Object.assign(picked, { lines: picked.full, asFirst: false }))) {
      CHOSEN_WORDS.some(max => fitsWith([picked], () => drawPicked(max, all)));
    }
    for (const block of blocks.filter(each => each.gone && keyOf(each) === 'found')) fitsWith([block], () => { block.gone = false; });
  }
}

/** A line of the first asking without the other reply it says or points to, as it reads for a line that has none. */
function withoutAlso(checkpoint) {
  const said = [...(checkpoint.asked ?? []).map(item => [item, askedResult]), ...(checkpoint.asked_earlier ?? []).map(item => [item, earlierResult])]
    .filter(([item]) => item.also).flatMap(([item, words]) => [ALSO.words, ALSO.pointer].map(level => [`: ${words(item, level)}`, `: ${words(item, ALSO.none)}`]));
  return line => {
    const found = said.find(([long]) => line.startsWith('- ') && line.endsWith(long));
    return found === undefined ? line : `${line.slice(0, -found[0].length)}${found[1]}`;
  };
}

/**
 * A line of the first asking, drawn again in the details question: what it
 * pointed to under More details is in the file the question's closing line
 * names, so it points there.
 */
function pointedAtFile(line) {
  return line
    .replace(SENTENCE_CUT, '(The rest is in the file below.)')
    .replace(/ more(, \d+ (?:worse|to settle first),|, and why,| answers?)? under More details\)/g, (_, said = '') => ` more${said} in the file below)`)
    .replace(/ \(more under More details\)$/, ' (more in the file below)')
    .replace(' (why under More details)', ' (why in the file below)')
    .replace(/, under More details\.$/, ', in the file below.');
}

/**
 * Where a details question names the whole brief when it could not hold it:
 * `{file, shown}`, the file `briefs/<gate>.md` in the run's folder and the
 * same path from the project root, as the person opens it.
 */
export function detailsBriefPath(state, gate) {
  const runDir = path.dirname(path.resolve(state));
  const file = path.join(runDir, 'briefs', `${gate}.md`);
  return { file, shown: path.relative(projectRootOf(runDir), file).split(path.sep).join('/') };
}

/**
 * The full brief's blocks in `moreDetails`'s order, each `{kind, text}`: the
 * kind is what the details question gives way by (`detailsPicker`).
 */
export function detailBlocks(checkpoint, also = ALSO.words) {
  const blocks = [];
  const push = (kind, text, node) => blocks.push(node === undefined ? { kind, text } : { kind, text, node });
  if (checkpoint.headline) push('done', `Done: ${checkpoint.headline}`);
  const { listed, listedMore, updated, updatedMore } = askedParts(checkpoint);
  const past = more => (more ? [`- ${more} more in the run's record, past the ${checkpoint.asked.length} listed here`] : []);
  if (listed.length) push('asked', [`**${askedCount(checkpoint)}**`, ...listed.map(item => `- ${item.line}. ${lineText(item.text)} — ${askedResult(item, also)}`), ...past(listedMore)].join('\n'));
  if (updated.length) push('updated', [`**${UPDATED_HEADING}**`, ...updated.map(item => `- ${item.line}. ${lineText(item.text)} — ${updatedResult(item)}`), ...past(updatedMore)].join('\n'));
  const picks = checkpoint.picks ?? [];
  if (picks.length) push('picked', ['**You chose**', ...picks.map(pick => `- ${pick.question} ${pick.answer}${pick.answered_in ? ` (answered in the sub-run "${pick.answered_in}")` : ''}`)].join('\n'));
  const held = heldOf(checkpoint);
  if (held.length) {
    push('held', [`**${HELD_HEADING}**`, ...held.map(item => `- ${item.question ? `${item.question}: ` : ''}${item.decision}${item.class ? ` (${classWords(item.class)})` : ''}${item.rationale ? ` — ${item.rationale}` : ''}${item.source ? ` — ${item.source}` : ''}`)].join('\n'));
  }
  const stories = storiesOf(checkpoint);
  if (stories.length) push('stories', [`**${STORIES_HEADING}**`, ...stories.map(story => `- ${story}`)].join('\n'));
  for (const closed of checkpoint.closed ?? []) push('closed', `**${closed.title}**\n${closed.summary}`, closed.node);
  const fixes = checkpoint.fixes ?? [];
  if (fixes.length) push('fixed', [`**${FIXED_HEADING}**`, ...fixes.map(fix => `- ${fixText(fix)}`)].join('\n'));
  const items = decided(checkpoint);
  if (items.length) {
    push('decided', [`**${decidedHeading(items)}**`, ...items.map(item => `- ${item.decision}${item.class ? ` (${classWords(item.class)})` : ''}${item.rationale ? ` — ${item.rationale}` : ''}${item.source ? ` — ${item.source}` : ''}`)].join('\n'));
  }
  const hosted = hostAnswers(checkpoint);
  if (hosted.length) {
    const names = [...new Set(hosted.map(each => hostLabel(each.host ?? '')).filter(name => name !== ''))];
    const who = names.length === 1 ? names[0] : 'The host';
    const titles = new Map((checkpoint.closed ?? []).map(each => [each.node, each.title]));
    push('hosted', [
      '**Answered by the host**',
      `${who} answered ${hosted.length} ${hosted.length === 1 ? 'question' : 'questions'} while nobody was there to answer.`,
      ...hosted.map(each => {
        const step = titles.has(each.node) ? lowered(titles.get(each.node)) : null;
        return `- ${each.question ? `${each.question}: ` : ''}${each.answer ?? each.decision}${each.as_recommended === false && each.recommended ? ` (recommended: ${each.recommended})` : ''}${step ? ` — ${step}` : ''}`;
      }),
    ].join('\n'));
  }
  const choices = choicesLine(checkpoint);
  if (choices) {
    const differs = checkpoint.decisions.operator.not_recommended ?? [];
    push('choices', ['**Your choices**', choices, ...differs.map(each => `- ${each.question ? `${each.question}: ` : ''}${choiceText(each, each.answer ?? each.decision)}${each.recommended ? ` (recommended: ${each.recommended})` : ''}`)].join('\n'));
  }
  const risks = checkpoint.risks ?? {};
  // An open item that names the option settling it says so by the option's label.
  const settledBy = risk => (checkpoint.options ?? []).find(option => option.id === risk.option)?.label ?? null;
  if (checkpoint.check_notes) push('check_notes', checkpoint.check_notes.join('\n'));
  if (checkpoint.second_check) {
    const { gone, notes, unread } = secondCheckDetails(checkpoint.second_check);
    push('second', checkpoint.second_check.lines.join('\n'));
    if (gone.length) push('gone', ['**Gone**', ...gone.map(text => `- ${capitalized(text)}`)].join('\n'));
    if (notes.length) push('unmatched', ['**Not matched or not checked**', ...notes.map(text => `- ${text}`)].join('\n'));
    if (unread.length) push('left_out', ['**Changed files that were not read**', ...unread.map(text => `- ${text}`)].join('\n'));
  }
  const riskLine = (risk, text = risk.risk, change = risk.change) => `- ${risk.ways ? riskText(risk) : text}${change ? ` → ${change}` : ''}${settledBy(risk) ? ` (settled by "${settledBy(risk)}")` : ''}${risk.shows ? ` — ${risk.shows}` : ''}${leftWords(risk) ? ` — ${leftWords(risk)}` : ''}${settledWords(risk) ? ` — ${settledWords(risk)}` : ''}${risk.went_past ? ` (you already saw this one at an earlier checkpoint${risk.reworded ? ', in other words' : ''})` : ''}`;
  // What is new comes first, then what the person already went past.
  const all = openRisks(checkpoint);
  const { groups: unseen, rest } = shownGroups(all);
  const groups = [...unseen, ...fixGroups(rest)];
  const open = groups.flatMap(([lead, ...same]) => [
    riskLine(lead, `${weightOpening(lead)}${capitalized(lead.risk)}`),
    ...same.map(risk => riskLine(risk, `${SAME_FIX}${capitalized(risk.risk)}`, risk.change === lead.change ? null : risk.change)),
  ]);
  if (open.length) push('open', ['**Open**', ...open].join('\n'));
  // What each of those points holds up, of those not seen yet.
  if (open.length) blocks.at(-1).marked = groups.flat().map(risk => (risk.went_past ? {} : { holds: risk.holds, harm: risk.harm }));
  // Where each group starts among those lines, when one holds several points.
  if (open.length > groups.length) blocks.at(-1).heads = groups.map((_, index) => 1 + groups.slice(0, index).flat().length);
  for (const { kind, full } of toldOf(checkpoint)) push(kind, full);
  const earlier = earlierOf(checkpoint);
  if (earlier.length) push('earlier', [`**${EARLIER_HEADING}**`, ...earlier.map(item => `- ${lineText(item.text)} — ${earlierResult(item, also)}`)].join('\n'));
  // Nothing to answer here: each names the step of this run that settles it.
  if (risks.later?.length) {
    push('later', [`**${LATER_HEADING}**`, ...risks.later.map(risk => `- ${risk.step_title ?? risk.step}: ${riskLine(risk).slice(2)}`)].join('\n'));
  }
  if (risks.tradeoff?.length) push('tradeoff', ['**Trade-offs accepted**', ...risks.tradeoff.map(risk => riskLine(risk))].join('\n'));
  if (risks.followup?.length) push('followup', ['**Follow-ups**', ...risks.followup.map(risk => riskLine(risk))].join('\n'));
  if (risks.resolved?.length) push('settled', ['**Settled**', ...risks.resolved.map(risk => riskLine(risk))].join('\n'));
  if (checkpoint.review?.length) {
    push('files', ['**Files**', ...checkpoint.review.map(each => `- ${each.path}${each.label ? ` — ${each.label}` : ''}${each.html ? ` (HTML: ${each.html})` : ''}`)].join('\n'));
  }
  const ways = waysOf(checkpoint);
  const nexts = ways.length > 1 ? ways.map(option => `Next (${lowered(option.label)}): ${nextText(option.next)}`) : [`Next: ${nextText(checkpoint.next)}`];
  // The reason the recommended continue is the one marked, whole: a labels-only
  // title may carry only its first sentences.
  const reasoned = (checkpoint.options ?? []).find(option => option.recommended && option.reason);
  if (reasoned) nexts.push(`Recommended (${lowered(reasoned.label)}): ${sentenceOf(reasoned.reason)}`);
  // A gate that recommends no option says why, so the choice is not read as an oversight.
  const unmarked = checkpoint.recommended;
  if (unmarked !== null && typeof unmarked === 'object' && unmarked.option === null && typeof unmarked.reason === 'string' && unmarked.reason.trim() !== '') {
    nexts.push(`No option is recommended: ${sentenceOf(unmarked.reason)}`);
  }
  if (suiteLine(checkpoint)) nexts.push(suiteLine(checkpoint));
  push('next', nexts.join('\n'));
  if (suiteLine(checkpoint) === NO_TESTS) push('no_tests', `**Why there are no tests to run**\n${checkpoint.no_tests.slice(NO_TESTS.length).trim()}`);
  return blocks;
}

// ---------------------------------------------------------------------------
// the panel above the question
// ---------------------------------------------------------------------------

/**
 * The checkpoint as a panel an editor extension draws above the question:
 * `{question, glance}`. `question` is the rich picker's, the one a session asks
 * with, so the extension knows the question the panel belongs to by comparing
 * it. `glance` is plain one-line text fitted to `PANEL_ROWS` — the checkpoint
 * and what it closes, the *Done* sentence, how many choices are held for
 * approval (at the head of the counts, so a cut never drops them), how much was decided, how much the
 * run fixed and how much is open, *Next* and *Review* — each line cut to the
 * rows left for it, so the extension draws it as it stands and counts nothing. It stays visible
 * whichever option is in focus. `earlier` is how many points earlier checkpoints left open that no step here speaks of.
 */
export function panelOf(checkpoint, gateTitle = null, earlier = 0) {
  const progress = checkpoint.progress ?? {};
  // The title is the gate's own, what the question under it decides; a gate
  // with none takes the first step that ran, since a skipped one closes
  // nothing a person reads.
  const closed = checkpoint.closed ?? [];
  const closing = gateTitle ?? (closed.find(each => !each.skipped) ?? closed[0])?.title ?? checkpoint.header;
  const open = listedRisks(checkpoint).length;
  const fixed = (checkpoint.fixes ?? []).length;
  const held = (checkpoint.held ?? []).length;
  const review = (checkpoint.review ?? []).map(each => each.path).join(', ');
  const settled = `${held ? `Held: ${held} · ` : ''}Decided: ${decidedCount(checkpoint)}${fixed ? ` · fixed: ${fixed}` : ''}`;
  const wanted = {
    title: `Checkpoint ${progress.checkpoint}/${progress.checkpoints_max} · ${closing}`,
    headline: checkpoint.headline ?? '',
    next: `Next: ${nextText(checkpoint.next)}`,
    review: review ? `Review: ${review}` : '',
    // A count cut in its row could be read as another number, so the longer words stand only where they fit.
    counts: !open && earlier && `${settled} · open risks: ${earlier} earlier`.length < ROW_CHARS ? `${settled} · open risks: ${earlier} earlier`
      : !open && earlier ? `${settled} · open earlier: ${earlier}` : `${settled} · open risks: ${open}`,
  };
  const fitted = fittedLines(wanted, PANEL_SHARES);
  return {
    question: richPicker(checkpoint).question,
    glance: PANEL_ORDER.filter(key => Object.hasOwn(fitted, key)).map(key => fitted[key]),
    checkpoint: { index: progress.checkpoint, total: progress.checkpoints_max },
    open_risks: open,
    parts: partsOf(checkpoint, { closing, open, fixed, held, earlier }),
  };
}

/**
 * Each of `wanted`'s texts on one line, in `shares`' order, cut to the rows
 * its share and the panel's rows left allow; a text that is empty, or finds
 * no row left, is left out.
 */
function fittedLines(wanted, shares) {
  const fitted = {};
  let left = PANEL_ROWS;
  for (const [key, share] of Object.entries(shares)) {
    const text = String(wanted[key] ?? '').replace(/\s+/g, ' ').trim();
    const rows = Math.min(share, left);
    if (!text || rows < 1) continue;
    // The longest line that costs `rows` rows is one character short of their width.
    fitted[key] = clip(text, rows * ROW_CHARS - 1);
    left -= rowsOf(fitted[key]);
  }
  return fitted;
}

/**
 * A question set's panel, the one a pending set shows above its question: the
 * step asking and where it stands among the run's phases, then the first
 * question's header and how many questions the set holds — never an option or
 * an answer, which the question itself carries. `title` is the asking step's
 * title and `position` its `{index, total}` among the phases, counted as the
 * status line counts them. Fitted to `PANEL_ROWS` as a gate's panel is, as a glance and as
 * labelled parts; `question` is the first question's text, so an extension
 * knows the question the panel belongs to by comparing it.
 */
export function questionPanelOf(checkpoint, { title: named, position }) {
  const questions = checkpoint.questions ?? [];
  const count = questions.length;
  const one = text => String(text ?? '').replace(/\s+/g, ' ').trim();
  const step = position?.index ? `Phase ${position.index} of ${position.total}` : 'Questions';
  const title = one(named ?? checkpoint.header);
  const header = one(questions[0]?.header);
  const counted = `${count} ${count === 1 ? 'question' : 'questions'}`;
  const glance = fittedLines({ title: `${step} · ${title}`, questions: header ? `${header} · ${counted}` : counted }, QUESTION_SHARES);
  const parts = [];
  let left = PANEL_ROWS;
  for (const [key, label, text] of [['title', step, title], ['questions', header || 'Questions', counted]]) {
    const rows = Math.min(QUESTION_SHARES[key], left);
    if (rows < 1) continue;
    const room = rows * ROW_CHARS - 1 - label.length - 1;
    const part = { key, label, text: clip(text, Math.max(0, room)), ...(key === 'questions' ? { count } : {}) };
    parts.push(part);
    left -= rowsOf(`${part.label} ${part.text}`);
  }
  return {
    kind: 'question',
    question: questions[0]?.question ?? checkpoint.ask,
    glance: ['title', 'questions'].filter(key => Object.hasOwn(glance, key)).map(key => glance[key]),
    position: position ?? null,
    questions: count,
    parts,
  };
}

/**
 * The same panel as labelled parts, for an extension that styles a label apart
 * from its text: `{key, label, text}` each, in `PANEL_ORDER`, and the review
 * part as files, `{label, path}` each (the path task-folder relative), with
 * `more` counting the files left out. The counts part carries the decisions as
 * its text, the open risks as words and a number, and `fixed`, how many fixes
 * the run applied, which an extension names only when it is not 0, and
 * `held`, how many choices wait for approval, present only when some do and
 * drawn at the head of the line. Fitted as
 * the glance is — a part costs the rows of its label, a space and its text,
 * the review part's files separated by two spaces — so a panel drawn from them
 * holds to `PANEL_ROWS`.
 */
function partsOf(checkpoint, { closing, open, fixed, held, earlier }) {
  const progress = checkpoint.progress ?? {};
  const one = text => String(text ?? '').replace(/\s+/g, ' ').trim();
  const wanted = {
    title: { label: `Checkpoint ${progress.checkpoint} of ${progress.checkpoints_max}`, text: one(closing) },
    headline: { label: 'Done', text: one(checkpoint.headline) },
    next: { label: 'Next', text: one(nextText(checkpoint.next)) },
    review: { label: 'Review', files: (checkpoint.review ?? []).map(each => ({ label: baseName(each.path), path: each.path })) },
    counts: { label: 'Decided', text: String(decidedCount(checkpoint)), risks: openWords(open, earlier) },
  };
  const fitted = {};
  let left = PANEL_ROWS;
  for (const [key, share] of Object.entries(PANEL_SHARES)) {
    const rows = Math.min(share, left);
    const part = wanted[key];
    if (rows < 1) continue;
    const room = rows * ROW_CHARS - 1 - part.label.length - 1;
    if (key === 'review') {
      const files = [];
      let more = part.files.length;
      for (const file of part.files) {
        const tail = more > 1 ? `  +${more - 1} more` : '';
        const used = [...files, file].map(each => each.label).join('  ').length + tail.length;
        if (used > room) break;
        files.push(file);
        more -= 1;
      }
      if (!files.length) continue;
      fitted.review = { key, label: part.label, files, more };
      left -= rowsOf(`${part.label} ${files.map(each => each.label).join('  ')}${more ? `  +${more} more` : ''}`);
      continue;
    }
    if (key === 'counts') {
      fitted.counts = { key, label: part.label, text: part.text, risks: part.risks, open, fixed, ...(held ? { held } : {}) };
      left -= rowsOf(`${held ? `Held: ${held} · ` : ''}${part.label} ${part.text}${fixed ? ` · ${fixed} fixed` : ''} · ${part.risks}`);
      continue;
    }
    if (!part.text && key !== 'title') continue;
    fitted[key] = { key, label: part.label, text: clip(part.text, Math.max(0, room)) };
    left -= rowsOf(`${part.label} ${fitted[key].text}`);
  }
  return PANEL_ORDER.filter(key => Object.hasOwn(fitted, key)).map(key => fitted[key]);
}

/** How many risks are open here, and how many earlier checkpoints left open. */
function openWords(open, earlier) {
  const count = n => `${n} open ${n === 1 ? 'risk' : 'risks'}`;
  if (!earlier) return open ? count(open) : 'no open risks';
  return open ? `${count(open)}, ${earlier} more from earlier checkpoints` : `${count(earlier)} from earlier checkpoints`;
}

/** A task-folder path's last segment, the name a file is known by in a short list. */
function baseName(file) {
  const parts = String(file).split('/').filter(part => part !== '');
  return parts.length ? parts[parts.length - 1] : String(file);
}

// ---------------------------------------------------------------------------
// the pickers
// ---------------------------------------------------------------------------

/** The checkpoint's options in picker order: the recommended first, then on, back, out. */
function ordered(checkpoint) {
  const rank = option => EFFECT_ORDER[option.effect] ?? EFFECT_ORDER.stop;
  const sorted = (checkpoint.options ?? [])
    .map((option, index) => ({ option, index }))
    .sort((a, b) => rank(a.option) - rank(b.option) || a.index - b.index)
    .map(({ option }) => option);
  return [...sorted.filter(option => option.recommended), ...sorted.filter(option => !option.recommended)];
}

/** What a picker keeps of an option beyond its words: the fields a revise is answered with. */
function answerFields(option, profile) {
  if (option.effect !== 'revise') return {};
  return {
    note: true,
    reruns: option.reruns ?? [],
    revision: option.revision ?? null,
    suggestions: option.suggestions ?? [],
    note_question: noteQuestion(option, profile),
  };
}

/**
 * The picker for a tool that lists four options, each with a description, and
 * shows no preview — Claude Code's. Nothing a person decides on may sit
 * anywhere else: text written before the question is not always drawn before
 * it. So the question is the glance, as the labels-only picker's is, then the
 * ask, and `also` after it — a line naming options the slots had no room for —
 * all within `QUESTION_MAX` (`fittedQuestion`). Each option's description says
 * what choosing it does (`describedText`), the recommended one's why included.
 * Labels and descriptions keep their words as written; the question is drawn
 * from the checkpoint `unmarked`, since the tool prints it as typed.
 */
export function richPicker(checkpoint, { also = '' } = {}) {
  const options = ordered(checkpoint).map(option => ({
    id: option.id,
    label: markedLabel(approvingLabel(checkpoint, option), option.recommended),
    description: describedText(checkpoint, option),
    recommended: option.recommended,
    ...answerFields(option, 'rich'),
  }));
  const shown = shownOf(checkpoint);
  // With every slot taken the question asks for "details" typed, before the options left unlisted.
  const typed = options.length >= PICKER_SLOTS.rich;
  const closing = [shown.ask, typed ? DETAILS_TYPED : '', also].filter(Boolean).join(' ');
  const question = heldToLimit([...fittedQuestion(shown, QUESTION_MAX - closing.length - 1), closing].join('\n'), closing);
  if (typed) return { question, options, details: 'typed' };
  return withDetails('rich', question, options);
}

/**
 * `question` within `QUESTION_MAX`, whatever its parts: a tool refuses a longer one, and then the person is asked
 * nothing. Everything that gives way in an order of its own has given way before this; what is left, one line longer
 * than the room, is cut at a word, `rest` says where all of it is, and `closing`, the ask, stays whole up to
 * `CLOSING_MAX`.
 */
export function heldToLimit(question, closing, rest = null) {
  if (question.length <= QUESTION_MAX) return question;
  const lines = question.slice(0, question.length - closing.length).trimEnd().split('\n');
  // A line that counts what went already says more of the rest than the plain pointer.
  const counted = lines.findIndex(line => /^\(\+\d+ more lines? under More details/.test(line));
  const said = counted === -1 ? [] : lines.splice(counted, 1);
  const cut = with_ => cutTo(lines.join('\n'), closing, with_);
  const plain = rest ?? said[0] ?? SENTENCE_CUT;
  const lost = rest === null ? lostFirst(lines, cut(plain).split('\n')) : '';
  return cut(lost === '' || said.length ? plain : SENTENCE_CUT.replace('.)', `${lost}.)`));
}

/** What waits on the person and is in `lines` but not whole in `kept`, as a pointer names it: `: open risks, held for your approval`. */
function lostFirst(lines, kept) {
  const lost = ['Open risks', HELD_HEADING].filter(name => {
    const at = lines.findIndex(line => line.startsWith(name));
    if (at === -1) return false;
    const end = lines.findIndex((line, index) => index > at && !line.startsWith('- '));
    return lines.slice(at, end === -1 ? undefined : end).some(line => !kept.includes(line));
  });
  return lost.length ? `: ${lost.map(lowered).join(', ')}` : '';
}

/** `head` cut to the room `rest` and `closing` leave it. */
function cutTo(head, closing, rest) {
  const end = clip(closing, CLOSING_MAX);
  return [clip(head, QUESTION_MAX - end.length - rest.length - 2), rest, ...(end === '' ? [] : [end])].join('\n');
}

/** The most of a question its closing lines may take, where they alone would fill it. */
const CLOSING_MAX = 1000;

/**
 * The glance a question carries, within `room` characters. The glance gives
 * way in its own order (`glance`); a line still too long on its own — one held
 * choice, one story — then goes whole, from the end, with one line saying how
 * many went and where they are. *Done*, *Next* and the owed-suite line never
 * go, nor an answer given to an open choice: they are what the person reads first and what the run owes; only a
 * first sentence of *Done* longer than the room itself is cut. With `least`
 * (`glance`), the replies that got worse, or their count, never go either.
 */
function fittedQuestion(checkpoint, room, least = null) {
  const lines = glance(checkpoint, { companion: 'name', budget: room, cap: room, least });
  const told = least !== null && newsOf(checkpoint).worse ? updatedLines(checkpoint, least, { sayWorse: true }) : [];
  const size = list => list.join('\n').length;
  if (size(lines) <= room) return lines;
  const kept = line => line.startsWith('Done: ') || line.startsWith('Next') || line.startsWith(CHOSE) || (line !== '' && line === suiteLine(checkpoint)) || (checkpoint.check_notes ?? []).includes(line) || told.includes(line);
  const out = [...lines];
  let gone = 0;
  const pointer = () => `(+${gone} more ${gone === 1 ? 'line' : 'lines'} under More details${lostFirst(lines, out)})`;
  for (let at = out.length - 1; at >= 0 && size(gone ? [...out, pointer()] : out) > room; at -= 1) {
    if (kept(out[at])) continue;
    out.splice(at, 1);
    gone += 1;
  }
  // A heading left with nothing under it goes too, counted with the rest.
  for (let at = out.length - 1; gone && at >= 0; at -= 1) {
    if (out[at].endsWith(':') && !kept(out[at]) && !(out[at + 1] ?? '').startsWith('- ')) {
      out.splice(at, 1);
      gone += 1;
    }
  }
  const fits = () => size(gone ? [...out, pointer()] : out) <= room;
  // Past that, once *Done* alone could not make the room: the lines kept above, in this order, the last of each first.
  const done = out.find(line => line.startsWith('Done: ')) ?? '';
  if (size(gone ? [...out, pointer()] : out) - done.length > room) {
    for (const goes of [line => (checkpoint.check_notes ?? []).includes(line), line => least === 0 && told.includes(line), line => line.startsWith(CHOSE)]) {
      for (let at = out.length - 1; at >= 0 && !fits(); at -= 1) {
        if (!goes(out[at])) continue;
        out.splice(at, 1);
        gone += 1;
      }
    }
  }
  const fitted = gone ? [...out, pointer()] : out;
  // One *Done* sentence longer than the whole room is the one thing left to cut,
  // and only then at a word: the ask, *Next* and the owed line still fit whole.
  const at = fitted.findIndex(line => line.startsWith('Done: '));
  const over = size(fitted) - room;
  if (over > 0 && at > -1) fitted[at] = `Done: ${sentencesWithin(fitted[at].slice(6), Math.max(0, fitted[at].length - 6 - over))}`;
  return fitted;
}

/**
 * An option's description on the picker that shows them: what choosing it
 * does, in whole sentences within `DESCRIPTION_MAX`. A continue says what it
 * leads to and, when recommended, why (what it approves is on its label). A
 * revise says what it leads to and how often the run has come back here, as
 * its consequence does. A stop says why when recommended, what it ends,
 * what stays and how many phases do not run.
 */
function describedText(checkpoint, option) {
  let sentences;
  if (option.effect === 'continue') {
    sentences = [option.consequence ? wayOnFitted(checkpoint, sentenceOf(option.consequence)) : ''];
    const reason = option.recommended && typeof option.reason === 'string' ? option.reason.trim() : '';
    // A consequence that already carries the reason is not followed by it again.
    const carried = reason && String(option.consequence ?? '').toLowerCase().includes(reason.replace(/[.!?]+$/, '').toLowerCase());
    if (reason && !carried) sentences.push(`${WHY_RECOMMENDED}${sentenceOf(reason)}`);
  } else if (option.effect === 'revise') {
    // The consequence says what the answer leads to and how often this checkpoint has sent the run back.
    sentences = [option.consequence ? sentenceOf(option.consequence) : rerunsLine(option)];
  } else {
    sentences = stopSentences(checkpoint, option);
  }
  return sentencesFitted(sentences.filter(Boolean), DESCRIPTION_MAX);
}

/** The least a description keeps of why nothing is recommended, its opening words and the start of the point. */
const WHY_NOT_MIN = 120;

/**
 * A way on's `consequence` with no room for all of it: the count of points left
 * for later goes first, so the step's reason stays whole. Why nothing is
 * recommended is never what goes: what follows it does, then its later
 * sentences or the end of the point it names, then the end of what choosing the way does.
 */
function wayOnFitted(checkpoint, consequence) {
  if (consequence.length <= DESCRIPTION_MAX) return consequence;
  const leaves = leavesBeside(checkpoint);
  const text = leaves === '' ? consequence : consequence.replace(` ${leaves}`, '');
  const why = checkpoint.recommended?.withheld ? notRecommendedFor(checkpoint.recommended.reason) : '';
  const at = why === '' ? -1 : text.indexOf(why);
  if (at < 0) return text;
  const said = sentencesWithin(why, Math.max(DESCRIPTION_MAX - at, WHY_NOT_MIN));
  return `${sentencesWithin(text.slice(0, at), DESCRIPTION_MAX - said.length)}${said}`;
}

/**
 * `sentences` joined while they fit `max`, whole: the first always, cut at a
 * sentence end if it alone runs past `max`; the rest drop from the end.
 */
function sentencesFitted(sentences, max) {
  if (!sentences.length) return '';
  let text = sentences[0].length > max ? sentencesWithin(sentences[0], max) : sentences[0];
  for (const next of sentences.slice(1)) {
    if (text.length + 1 + next.length > max) break;
    text = `${text} ${next}`;
  }
  return text;
}

/**
 * The picker for a tool that shows labels only. The question carries the
 * glance, then the ask last, so the ask and the options stay on screen on a
 * short pane; each title carries what choosing it does after a dash. The tool
 * prints text as typed, so it is drawn from the checkpoint `unmarked`, before
 * anything is cut: a cut item never keeps half a pair of backticks.
 */
export function plainPicker(checkpoint) {
  const shown = shownOf(checkpoint);
  const question = [...glance(shown, { companion: 'name', lines: Infinity, budget: Infinity }), ...[nothingRecommended(shown)].filter(Boolean), shown.ask].join('\n');
  const options = ordered(shown).map(option => ({
    id: option.id,
    label: markedLabel(plainTitle(shown, option), option.recommended),
    recommended: option.recommended,
    ...answerFields(option, 'plain'),
  }));
  return withDetails('plain', question, options);
}

/**
 * The entry a single choice with no answer filled in opens on. The tool puts
 * its marker on the first entry whether or not the form names a default, so
 * that entry decides nothing: its value is empty, which comes back as no
 * answer (`emptyAnswer` in the state writer, and the after-question hook).
 */
export const NO_ANSWER = { const: '', title: 'No answer yet' };

/** `choices` of a single choice that opens with no answer filled in, `NO_ANSWER` first. */
export const openChoices = choices => [NO_ANSWER, ...choices];

/** The one property of a labels-only picker's form, by which the answer comes back. */
export const FORM_PROPERTY = 'decision';

/**
 * A labels-only picker as the asking tool's own arguments: the question whole
 * as the message, and a form of one property whose choices are the options in
 * order, each its id as the value and its label as the title, the recommended
 * one as the default, unless `filled` is false: a form whose answer decides
 * what the product does opens empty (`openChoices`), so that one key press
 * never accepts it.
 * Built here so the session passes it as it stands: a form
 * composed by hand reworded the message, dropped options and added fields.
 */
export function formOf({ question, header, options }, { filled = true } = {}) {
  const recommended = filled ? options.find(option => option.recommended) : undefined;
  const choices = options.map(option => ({ const: option.id, title: option.label }));
  const property = {
    type: 'string',
    title: header,
    oneOf: recommended ? choices : openChoices(choices),
    ...(recommended ? { default: recommended.id } : {}),
  };
  return {
    message: question,
    requestedSchema: { type: 'object', properties: { [FORM_PROPERTY]: property }, required: [FORM_PROPERTY] },
  };
}

/**
 * A revise's note question as the labels-only tool's own arguments: the
 * question as the message, and one property, `note`, whose choices are the
 * suggestions — any of them, none recommended, each its note as both value and
 * title, so the chosen values, one per line, are the note. With fewer than two
 * suggestions the property is text, and the reply is the note.
 */
export function noteForm(noteQuestion) {
  const property = noteQuestion.multi_select
    ? { type: 'array', title: noteQuestion.header, items: { anyOf: noteQuestion.options.map(option => ({ const: option.label, title: option.label })) } }
    : { type: 'string', title: noteQuestion.header };
  return {
    message: unmarked(noteQuestion.question),
    requestedSchema: { type: 'object', properties: { [NOTE_PROPERTY]: property }, required: [NOTE_PROPERTY] },
  };
}

/** The one property of a note question's form. */
export const NOTE_PROPERTY = 'note';

/**
 * The picker with descriptions as the asking tool's own arguments: one
 * question, single choice, its options in order, each its label and its
 * description — and nothing else. The picker's other fields (ids, what a
 * revise re-runs, its note question) are what an answer is recorded with, and
 * a session handed them beside the question picked the fields to pass itself.
 * `answerLines` says them in words instead.
 */
export function callOf({ question, header, options }) {
  return {
    questions: [{
      question,
      ...(header ? { header } : {}),
      multiSelect: false,
      options: options.map(option => ({
        label: option.label,
        ...(option.description ? { description: option.description } : {}),
      })),
    }],
  };
}

/**
 * What each answer to `callOf`'s question means, one line an option, in the
 * call's order: the write that records a continue or a stop on `gate` — the
 * patch itself (`answerPatch`), since a line that named the id alone left the
 * key it goes under to be guessed — the call that prints a revise's note
 * question (`noteCall(id)`), and that More details is never an answer —
 * under `detailsAsk`, the rich profile's, that the details call prints the
 * question to ask in its place. An option that asks something first
 * (`asks_first`) gives that call and is recorded nowhere. An open choice's
 * question (`choicePicker`) adds the options it only named, and how words
 * typed in place of one are read.
 */
export function answerLines({ options, directions = null, choice = null, details = 'option', details_call: again = null }, { gate, noteCall, detailsAsk = false, typed = true }) {
  const meaning = option => {
    if (option.details) {
      return detailsAsk
        ? `never recorded — ask the question ${option.call ?? 'the details: call'} prints, whole, in place of this one`
        : 'never recorded — write out what the details: call prints, then ask this again';
    }
    if (option.asks_first) return asksFirstLine(option.asks_first);
    if (option.way) return `record it through write-state --next: ${wayPatch(gate, option.way)}`;
    if (option.explained) {
      return 'never recorded — write {"explanation": "<what each way changes and for whom, and what the document says, in a few plain sentences>"} to the patch file — '
        + `${EXPLAINING}, then run ${option.explained} and ask what it prints`;
    }
    // A direction picker's rows: a direction records its mark, a drawing round its fixed note.
    if (option.mark) return `record its mark through write-state --next: ${markPatch(gate, option.option, option.mark)}`;
    if (option.revise_note) return reviseLine(option.option, option.revise_note);
    if (option.note_question) return `ask its note before anything is written, as this prints it — ${noteCall(option.id)}`;
    return `record it through write-state --next: ${answerPatch(gate, option.id)}`;
  };
  const lines = options.map(option => `answer ${JSON.stringify(choice === null ? option.label : option.title)}: ${meaning(option)}`);
  if (choice !== null) {
    return [
      ...lines,
      ...choice.named.map(option => `answer named ${JSON.stringify(option.title)}: ${meaning(option)}`),
      ...(typed ? [`answer typed: the person's own words — a listed or named option is that option; "details" is More details; ${ownWords(choice)}`] : []),
    ];
  }
  // Typed for want of a place, "details" asks the same question again only through a call that says which.
  if (detailsAsk && again !== null && details === 'typed') lines.push(`answer typed "details": never recorded — ask the question ${again} prints, whole, in place of this one`);
  if (directions === null) return lines;
  // A host whose own line carries typed words reads them there (`typed` false).
  return [...lines, ...namedLines(directions, gate), ...(typed ? [`answer typed: the person's own words — ${typedReading(directions, gate)}`] : [])];
}

/** What an explanation of an open choice says of the ways, for every line that asks for one. */
export const EXPLAINING = 'say which way the step leans to and why, or what is missing to lean to one, when the choice says so, and recommend none of your own';

/**
 * How words typed at an open choice's question answer it, and what becomes of
 * a detail they leave out: the document's recommendation, since the run makes
 * none here, else one more question, asked through the engine so that a host's
 * report of who answered covers the pick.
 */
const OWN_WORDS = 'anything else answers the choice: record it whole with "words" in place of "way", also when it opens with a listed way and asks for more. '
  + 'A detail those words leave out: use the one the document recommends, send it beside "words" as "detail": "<the detail alone>", never inside "words", and say which you used in your reply and in the document. '
  + 'When the document recommends none, record nothing yet: ask once more, now, by the "Ask me first" call, its explanation naming the missing detail and two to four complete answers, then record both answers together in "words"';

/** The same, and while the checkpoint has another choice open, what is said of words that settle that one too. */
const ownWords = choice => (choice.more
  ? `${OWN_WORDS}; when the words also settle another open choice, first tell the person which question and what you take as its answer, then record it under that choice's own name`
  : OWN_WORDS);

/** An option that asks something before it is an answer: the call that prints that question. */
function asksFirstLine(call) {
  return `not recorded yet — run ${call} and ask what it prints`;
}

/** A way picked, `{choice, way}`, as the patch `write-state --next` takes: an item of the checkpoint, which stays open. */
function wayPatch(gate, { choice, way }) {
  return `{"node_summaries": {${JSON.stringify(gate)}: {"decisions": [{"choice": ${JSON.stringify(choice)}, "way": ${JSON.stringify(way)}}]}}}`;
}

/**
 * Whether a picker needs its answer lines on a tool that returns option ids:
 * an open choice's question, and one with an option that asks something
 * first, hold ids that no checkpoint answer is recorded by.
 */
export function needsAnswerLines(picker) {
  return Boolean(picker.choice) || (picker.options ?? []).some(option => option.asks_first);
}

/**
 * A revise's note question for the tool with descriptions: `{call, lines}` when
 * the suggestions fill a picker — the tool's arguments, any of the
 * suggestions, none recommended, and the lines that give the note each label
 * sends, how the note is put together and the write that sends it — or
 * `{text, yes, send}` with fewer than two, since the tool lists two options at
 * the least and none are made up: the question to send as a message, the one
 * suggestion's note a reply of "yes" sends, or null, and the same send line.
 * `revise` is the call that sends the note: `gate-revise`, its target and the
 * option.
 */
export function noteCallOf(option, revise) {
  const suggestions = option.suggestions ?? [];
  const asked = option.note_question;
  const send = `send it: ${revise}: {"note": "<the note>"}`;
  if (suggestions.length < PICKER_MIN) return { text: asked.question, yes: suggestions[0]?.note ?? null, send };
  return {
    call: {
      questions: [{
        question: asked.question,
        header: asked.header,
        multiSelect: true,
        options: suggestions.map(each => ({ label: each.label, ...(each.description ? { description: each.description } : {}) })),
      }],
    },
    lines: [
      ...suggestions.map(each => `note ${JSON.stringify(each.label)}: ${each.note}`),
      'the note: the note of each option chosen on a line of its own, then any text typed, its lines kept; nothing chosen and nothing typed is no note',
      send,
    ],
  };
}

// ---------------------------------------------------------------------------
// Codex's question tool
// ---------------------------------------------------------------------------

/**
 * The line a Codex question ends with, for the full write-up: the tool lists
 * no More details, and a person asks for it in None of the above's note.
 */
export const CODEX_DETAILS = {
  brief: 'For the full brief, choose None of the above and write "details" in its note.',
  context: 'For the full context, choose None of the above and write "details" in its note.',
};

/** `text` within a Codex header's characters, of whole words (`wordsHeader`). */
export function codexHeader(text) {
  const chars = [...String(text ?? '')];
  return chars.length <= CODEX_ASK.header ? chars.join('') : wordsHeader(chars.join(''), 'Question');
}

/**
 * One Codex question, `{question, labels}`: `question` the call's entry and
 * `labels` its entry of the label map. `options` are the question's own, each
 * `{id, label, description, recommended, value?}`, the label bare: the
 * recommended one goes first, its label marked, and the first that fit are
 * listed — `last`, when given, always in the last slot — while the rest are
 * named in the question, to be taken through None of the above's note.
 * `lines` close the question. The map takes each listed label to `value`, or
 * to the option's id.
 */
export function codexQuestion({ id, header, question, options, last = null, lines = [] }) {
  const ranked = [...options.filter(option => option.recommended), ...options.filter(option => !option.recommended)];
  const room = CODEX_ASK.options - (last ? 1 : 0);
  const listed = [...ranked.slice(0, room), ...(last ? [last] : [])];
  const rest = ranked.slice(room);
  const named = rest.length ? [`Also offered, not listed: ${rest.map(option => option.label).join('; ')}${CODEX_NAMED_CLOSE}`] : [];
  return {
    question: {
      id,
      header: codexHeader(header),
      question: [question, ...named, ...lines].join('\n'),
      options: listed.map(option => ({ label: markedLabel(option.label, option.recommended), description: option.description || option.label })),
    },
    labels: Object.fromEntries(listed.map(option => [option.label, option.value ?? option.id])),
  };
}

/**
 * A labels-only picker as Codex's question tool takes it, `{call, labels}`:
 * one question, `decision` (FORM_PROPERTY), its options the gate's own in
 * order. A labels-only title reads `<label> — <what it does>`, so the label is
 * the part before the dash and the description the part after, its first
 * letter raised; More details is no option, and the question's last line
 * says how to ask for the brief.
 */
export function codexGateForm({ question, header, options, directions = null }) {
  if (directions !== null) return codexDirectionForm({ question, header, options, directions });
  const own = options.filter(option => !option.details).map(option => {
    const title = unrecommended(option.label);
    const at = title.indexOf(' — ');
    const what = at < 0 ? title : title.slice(at + 3);
    return { id: option.id, label: at < 0 ? title : title.slice(0, at), description: `${what.charAt(0).toUpperCase()}${what.slice(1)}`, recommended: option.recommended === true };
  });
  const lines = options.some(option => option.details) ? [CODEX_DETAILS.brief] : [];
  const asked = codexQuestion({ id: FORM_PROPERTY, header, question, options: own, lines });
  return { call: { questions: [asked.question] }, labels: { [FORM_PROPERTY]: asked.labels } };
}

/**
 * What each answer to a gate's Codex question means, one line an option, as
 * `answerLines` says them, each by the label the call shows it under — an
 * option named only in the question by its own — then the line for None of
 * the above: its note is the person's words, "details" asks for the brief
 * (`details`, the call that prints it), and empty it is no answer.
 */
export function codexAnswerLines(picker, { gate, noteCall, details }) {
  const shown = new Map(Object.entries(picker.labels?.[FORM_PROPERTY] ?? {}).map(([label, id]) => [id, label]));
  const options = picker.options.filter(option => !option.details).map(option => ({
    ...option,
    label: shown.has(option.id) ? markedLabel(shown.get(option.id), option.recommended) : bareLabel(option),
  }));
  const directions = picker.directions ?? null;
  const choice = picker.choice ?? null;
  const typed = choice !== null ? `; ${ownWords(choice)}` : directions === null ? '' : `; any other note: ${typedReading(directions, gate)}`;
  return [
    ...answerLines({ options, directions, choice }, { gate, noteCall, typed: false }),
    `answer None of the above: its note is the person's own words — "details" is More details, never recorded: write out what ${details} prints, then ask this again; an option's name, listed or not, is that option, recorded as its line says; with no note nobody answered: ask again${typed}`,
  ];
}

/**
 * A revise's note question on Codex: `{call, labels, lines}` with two or more
 * suggestions — one question, `note` (NOTE_PROPERTY), a single choice of up to
 * three of them, none recommended, each label mapped to the note it sends, and
 * the lines that give each note, what None of the above's note is and the
 * write that sends it — or, with fewer, `noteCallOf`'s text form, the question
 * as words to send, since the tool lists two options at the least.
 */
export function codexNoteCallOf(option, revise) {
  const suggestions = (option.suggestions ?? []).slice(0, CODEX_ASK.options);
  if (suggestions.length < PICKER_MIN) return noteCallOf(option, revise);
  const asked = codexQuestion({
    id: NOTE_PROPERTY,
    header: option.note_question.header,
    question: unmarked(option.note_question.question),
    options: suggestions.map(each => ({ id: each.note, value: each.note, label: unmarked(each.label), description: unmarked(each.description || each.note), recommended: false })),
  });
  return {
    call: { questions: [asked.question] },
    labels: { [NOTE_PROPERTY]: asked.labels },
    lines: [
      ...Object.entries(asked.labels).map(([label, note]) => `note ${JSON.stringify(label)}: ${note}`),
      'answer None of the above: its note, the person\'s own words, is the note; with no note nobody answered: ask again',
      `send it: ${revise}: {"note": "<the note>"}`,
    ],
  };
}

// ---------------------------------------------------------------------------
// The Antigravity CLI's question tool
// ---------------------------------------------------------------------------

/**
 * One Antigravity CLI question, `{question, labels}`: `question` the call's
 * entry and `labels` its entry of the label map, which the caller keys by the
 * question's place in the call (`A1`, `A2`, …). `options` are the question's
 * own, each `{id, label, description, recommended, value?}`, the label bare:
 * every one is listed, the recommended first, their labels marked, the rest in
 * their order, then `last` when given, then the labels of `unmapped` (More
 * details), which are never an answer. The text is `question`, then `lines`,
 * then one `- <label>: <description>` line an option that has a description.
 * The map takes each listed label to `value`, or to the option's id.
 */
export function agyQuestion({ id, question, options, multi = false, last = null, unmapped = [], lines = [] }) {
  const ranked = [...options.filter(option => option.recommended), ...options.filter(option => !option.recommended), ...(last ? [last] : [])];
  const described = ranked.filter(option => option.description).map(option => `- ${option.label}: ${option.description}`);
  return {
    question: {
      question: [question, ...lines, ...described].join('\n'),
      options: [...ranked.map(option => markedLabel(option.label, option.recommended)), ...unmapped],
      is_multi_select: multi,
    },
    labels: { question: id, multi, labels: Object.fromEntries(ranked.map(option => [option.label, option.value ?? option.id])) },
  };
}

/**
 * A labels-only picker as the Antigravity CLI's question tool takes it,
 * `{call, labels}`: one single-select question, `decision` (FORM_PROPERTY),
 * its options the gate's own in order, each label the part of its title
 * before the dash and its description the part after, its first letter
 * raised, as `codexGateForm` splits them — then More details, listed and never
 * an answer.
 */
export function agyGateForm({ question, options, directions = null }) {
  if (directions !== null) return agyDirectionForm({ question, options });
  const own = options.filter(option => !option.details).map(option => {
    const title = unrecommended(option.label);
    const at = title.indexOf(' — ');
    const what = at < 0 ? '' : title.slice(at + 3);
    return { id: option.id, label: at < 0 ? title : title.slice(0, at), description: what && `${what.charAt(0).toUpperCase()}${what.slice(1)}`, recommended: option.recommended === true };
  });
  const asked = agyQuestion({ id: FORM_PROPERTY, question, options: own, unmapped: options.filter(option => option.details).map(option => option.label) });
  return { call: { questions: [asked.question] }, labels: { A1: asked.labels } };
}

/**
 * What each answer to a gate's Antigravity CLI question means, one line an
 * option, as `answerLines` says them, each by the label the call shows it
 * under; More details naming the call that prints the brief (`details`), the
 * person's Write-in words, and an answer of User Skipped or nothing, which is
 * no answer.
 */
export function agyAnswerLines(picker, { gate, noteCall, details }) {
  const shown = new Map(Object.entries(picker.labels?.A1?.labels ?? {}).map(([label, id]) => [id, label]));
  const options = picker.options.filter(option => !option.details).map(option => ({
    ...option,
    label: shown.has(option.id) ? markedLabel(shown.get(option.id), option.recommended) : bareLabel(option),
  }));
  const more = picker.options.filter(option => option.details).map(option => `answer ${JSON.stringify(option.label)}: never recorded — write out what ${details} prints, then ask this again`);
  const directions = picker.directions ?? null;
  const choice = picker.choice ?? null;
  const typed = choice !== null ? `; "details" is More details, never recorded: write out what ${details} prints, then ask this again; ${ownWords(choice)}`
    : directions === null ? '' : `; any other words: ${typedReading(directions, gate)}`;
  return [
    ...answerLines({ options, directions, choice }, { gate, noteCall, typed: false }),
    ...more,
    `answer Write-in: the person's own words — the option they name, recorded as its line says, or typed text where the question takes it${typed}`,
    'answer User Skipped, or empty: no answer, nobody answered — ask again through the engine',
  ];
}

/**
 * A revise's note question on the Antigravity CLI: `{call, labels, lines}`
 * with two or more suggestions — one multi-select question, `note`
 * (NOTE_PROPERTY), of every suggestion, none recommended, each label mapped to
 * the note it sends, and the lines that give each note, how the note is put
 * together and the write that sends it — or, with fewer, `noteCallOf`'s text
 * form, the question as words to send.
 */
export function agyNoteCallOf(option, revise) {
  const suggestions = option.suggestions ?? [];
  if (suggestions.length < PICKER_MIN) return noteCallOf(option, revise);
  const asked = agyQuestion({
    id: NOTE_PROPERTY,
    question: unmarked(option.note_question.question),
    options: suggestions.map(each => ({ id: each.note, value: each.note, label: unmarked(each.label), description: unmarked(each.description || each.note), recommended: false })),
    multi: true,
  });
  return {
    call: { questions: [asked.question] },
    labels: { A1: asked.labels },
    lines: [
      ...Object.entries(asked.labels.labels).map(([label, note]) => `note ${JSON.stringify(label)}: ${note}`),
      'the note: each note chosen on a line of its own, or the Write-in text, its lines kept',
      `send it: ${revise}: {"note": "<the note>"}`,
    ],
  };
}

// ---------------------------------------------------------------------------
// opencode's question tool
// ---------------------------------------------------------------------------

/** `text` within an opencode header's characters, of whole words (`wordsHeader`). */
export function opencodeHeader(text) {
  const chars = [...String(text ?? '')];
  return chars.length <= OPENCODE_ASK.header ? chars.join('') : wordsHeader(chars.join(''), 'Question');
}

/**
 * One opencode question, `{question, labels}`: `question` the call's entry and
 * `labels` its label map entry's labels. `options` are the question's own,
 * each `{id, label, description, recommended, value?}`, the label bare: the
 * recommended one goes first, its label marked, and every option is listed,
 * since the tool limits no count. `multiple` asks a multi-select whole. The
 * map takes each label to `value`, or to the option's id.
 */
export function opencodeQuestion({ header, question, options, multiple = false }) {
  const ranked = [...options.filter(option => option.recommended), ...options.filter(option => !option.recommended)];
  return {
    question: {
      header: opencodeHeader(header),
      question,
      options: ranked.map(option => ({ label: markedLabel(option.label, option.recommended), description: option.description || option.label })),
      multiple: multiple === true,
    },
    labels: Object.fromEntries(ranked.map(option => [option.label, option.value ?? option.id])),
  };
}

/**
 * A labels-only picker as opencode's question tool takes it, `{call,
 * labels}`: one question, its options the gate's own in order, and its label
 * map an array of one entry, `decision` (FORM_PROPERTY). A labels-only title
 * reads `<label> — <what it does>`, so the label is the part before the dash
 * and the description the part after, its first letter raised, as on Codex;
 * More details stays an option, described as the full brief.
 */
export function opencodeGateForm({ question, header, options, directions = null }) {
  if (directions !== null) return opencodeDirectionForm({ question, header, options });
  const own = options.map(option => {
    if (option.details) return { id: option.id, label: unrecommended(option.label), description: DETAILS_DESCRIPTION, recommended: false };
    const title = unrecommended(option.label);
    const at = title.indexOf(' — ');
    const what = at < 0 ? title : title.slice(at + 3);
    return { id: option.id, label: at < 0 ? title : title.slice(0, at), description: `${what.charAt(0).toUpperCase()}${what.slice(1)}`, recommended: option.recommended === true };
  });
  const asked = opencodeQuestion({ header, question, options: own });
  return { call: { questions: [asked.question] }, labels: [{ id: FORM_PROPERTY, labels: asked.labels }] };
}

/**
 * What each answer to a gate's opencode question means, one line an option,
 * as `answerLines` says them, each by the label the call shows it under; then
 * More details, never recorded (`details`, the call that prints the brief);
 * then a typed answer: the person's own words, "details" meaning More details,
 * and a dismissed form, an empty answer or Unanswered nobody's answer.
 */
export function opencodeAnswerLines(picker, { gate, noteCall, details }) {
  const shown = new Map(Object.entries(picker.labels?.[0]?.labels ?? {}).map(([label, id]) => [id, label]));
  const options = picker.options.filter(option => !option.details).map(option => ({
    ...option,
    label: shown.has(option.id) ? markedLabel(shown.get(option.id), option.recommended) : bareLabel(option),
  }));
  const more = picker.options.find(option => option.details);
  const directions = picker.directions ?? null;
  const choice = picker.choice ?? null;
  const typed = choice !== null ? `; ${ownWords(choice)}` : directions === null ? '' : `; any other words: ${typedReading(directions, gate)}`;
  return [
    ...answerLines({ options, directions, choice }, { gate, noteCall, typed: false }),
    ...(more ? [`answer ${JSON.stringify(shown.get(more.id) ?? unrecommended(more.label))}: never recorded — write out what ${details} prints, then ask this again`] : []),
    `answer typed: the person's own words — "details" is More details, never recorded: write out what ${details} prints, then ask this again; an option's name is that option, recorded as its line says; dismissed, empty or Unanswered, nobody answered: ask again${typed}`,
  ];
}

/**
 * A revise's note question on opencode: `{call, labels, lines}` with two or
 * more suggestions — one question asked as a multi-select of them, none
 * recommended, each label mapped to the note it sends, and the lines that
 * give each note, how the note is put together and the write that sends it —
 * or, with fewer, `noteCallOf`'s text form, the question as words to send.
 */
export function opencodeNoteCallOf(option, revise) {
  const suggestions = option.suggestions ?? [];
  if (suggestions.length < PICKER_MIN) return noteCallOf(option, revise);
  const asked = opencodeQuestion({
    header: option.note_question.header,
    question: unmarked(option.note_question.question),
    options: suggestions.map(each => ({ id: each.note, value: each.note, label: unmarked(each.label), description: unmarked(each.description || each.note), recommended: false })),
    multiple: true,
  });
  return {
    call: { questions: [asked.question] },
    labels: [{ id: NOTE_PROPERTY, labels: asked.labels }],
    lines: [
      ...Object.entries(asked.labels).map(([label, note]) => `note ${JSON.stringify(label)}: ${note}`),
      'the note: the note of each option chosen on a line of its own, then any text typed, its lines kept; dismissed, or nothing chosen and nothing typed, is no note: ask again',
      `send it: ${revise}: {"note": "<the note>"}`,
    ],
  };
}

/** An inline code span: a run of backticks, the code, and a run of the same length. */
const CODE_SPAN = /(?<!`)(`+)([^`\n][^\n]*?)(?<!`)\1(?!`)/g;

/**
 * `text` with the backticks of each inline code span dropped and the code
 * kept — "Preserve `list()`" reads "Preserve list()" — and the one space a
 * span may pad its code with on each side. A backtick with no partner is left
 * as it is.
 */
export function unmarked(text) {
  return text.replace(CODE_SPAN, (span, ticks, code) => code.replace(/^ ([^]*[^ ][^]*) $/, '$1'));
}

/** `value` with every string in it `unmarked`; ids and paths carry no backticks, so they pass as they are, as does a mark kept under a symbol. */
function unmarkedAll(value) {
  if (typeof value === 'string') return unmarked(value);
  if (Array.isArray(value)) return value.map(unmarkedAll);
  if (value !== null && typeof value === 'object') return { ...value, ...Object.fromEntries(Object.entries(value).map(([key, field]) => [key, unmarkedAll(field)])) };
  return value;
}

/**
 * The checkpoint as a picker draws it: `unmarkedAll`, its open points opening
 * with a capital (`capitalized`), read before the backticks go, since they are
 * what says that a first word is a name in code.
 */
function shownOf(checkpoint) {
  const open = checkpoint.risks?.open;
  const risks = open ? { ...checkpoint.risks, open: open.map(risk => (risk.ways ? risk : { ...risk, risk: capitalized(risk.risk) })) } : checkpoint.risks;
  return unmarkedAll({ ...checkpoint, risks });
}

/** What no plain word holds: a digit, a path's or a name's punctuation, or a capital after its first letter. */
const CODE_WORD = /[\d_/\\.$@()=<>#`]|^.+\p{Lu}/u;

/** `text` opening with a capital letter, unless its first word is a name in code, a path or code. */
function capitalized(text) {
  const first = /^\S*/.exec(text)[0].replace(/[.,;:!?]+$/, '');
  return CODE_WORD.test(first) ? text : text.charAt(0).toUpperCase() + text.slice(1);
}

/** What every way on says beside a recommended one: the points it leaves for before the next step; '' beside any other. */
const leavesBeside = ({ options, risks }) => (options.some(each => each.recommended && each.effect === 'continue') ? leavesOpen(risks?.open ?? []) : '');

/** The most of that reason a question with rows of its own to name keeps: the rows are said after it. */
const WHY_NOT_MAX = 200;

/** Why the checkpoint recommends nothing, as the line above its ask where no option's description says it; '' where one is recommended. */
function nothingRecommended({ recommended }, max = Infinity) {
  if (!recommended?.withheld) return '';
  return `No option is recommended: ${sentencesWithin(sentenceOf(recommended.reason), max)}`;
}

/** An option's title on a labels-only picker: its label and, after a dash, what it does. */
function plainTitle(checkpoint, option) {
  if (option.effect === 'continue') {
    const label = approvingLabel(checkpoint, option);
    // What a recommended way on leaves for before the next step stands ahead of why.
    const said = [leavesBeside(checkpoint), option.reason ? reasonText(option.reason) : ''].filter(Boolean).join(' ');
    return said ? `${label} — ${said}` : label;
  }
  // A revise says what it leads to, in its outcome's own words.
  if (option.effect === 'revise') return `${option.label} — ${option.outcome ?? OUTCOMES.revise}`;
  const why = option.recommended ? stopReason(checkpoint) : '';
  return `${option.label} — ${why ? reasonText(why) : 'keeps everything written so far'}`;
}

/**
 * The options with More details last, never recommended, while the tool has a
 * slot free — otherwise the question asks for "details" to be typed (the rich
 * picker reserves that sentence itself, inside its limit, and never reaches it here).
 */
function withDetails(profile, question, options) {
  if (!options.length) return { question, options, details: 'none' };
  if (options.length < PICKER_SLOTS[profile]) {
    const details = { id: MORE_DETAILS_ID, label: 'More details', recommended: false, details: true };
    if (profile === 'rich') details.description = RICH_DETAILS_DESCRIPTION;
    return { question, options: [...options, details], details: 'option' };
  }
  return { question: `${question} ${DETAILS_TYPED}`, options, details: 'typed' };
}

// ---------------------------------------------------------------------------
// an open product choice's picker
// ---------------------------------------------------------------------------

/** The header of an open choice's question when no word of it fits, on every host. */
const CHOICE_HEADER = 'Choice';

/** The header of the open choice `question`, on every host, told apart from `others`, the questions listed before it at its checkpoint. */
export const openChoiceHeader = (question, others = []) => choiceHeader(unmarked(questionShown(question)), others.map(other => unmarked(questionShown(other))), CHOICE_HEADER);

/** What a way does when its document says nothing of what it brings. */
const WAY_RECORDED = 'Recorded as your answer; the document then says it.';

/** What "Ask me first" does. */
const ASK_FIRST = 'Explains what each way changes and for whom, then asks this again. Nothing is recorded.';

/**
 * What going past leaves behind, after what the one way on does; and where
 * that way is still to be chosen. Going past leaves every open choice open,
 * so with more than one it says how many.
 */
const leftOpen = count => count > 1
  ? `The ${count} open choices are recorded as left open by you; a later step that needs one asks you.`
  : 'The choice is recorded as left open by you; a later step that needs it asks you.';
const whichWayOn = count => count > 1
  ? `Asks which way on next. The ${count} open choices are then recorded as left open by you.`
  : 'Asks which way on next. The choice is then recorded as left open by you.';

/** The characters of a rich question kept for what finished, however long an explanation runs. */
const OPENING_ROOM = 200;

/** Why a way on is not the one marked, as the sentence after its consequence. */
export function notRecommendedFor(reason) {
  return ` Not recommended: ${sentenceOf(reason)}`;
}

/**
 * The picker of the first of `choices`, the product choices still unanswered
 * at a checkpoint: asked before the checkpoint's own question, its ways first,
 * then "Ask me first", then going on without it, none recommended. The
 * options fill the tool's places in that order; the rest, every revise the
 * checkpoint offers and its stop are named in the question, so the same
 * options stand on every host. `codex` says the plain profile's tool is
 * Codex's, with three places and a note for what is typed.
 *
 * A way's id is `<choice>/<way id>` and the question's own are
 * `<choice>/ask-first` and, when going past is no answer yet,
 * `<choice>/go-on`: a note saying who answered holds one of them. With one way
 * on that takes no mark, going past is that continue, recorded as ever;
 * otherwise it asks which way on (`past`, the call that prints that question).
 *
 * The question opens as the checkpoint's does, what finished, what was found,
 * the replies to a change the person asked for and what to review, then says what a step advised or withheld, the
 * `explanation` the person asked for, and how many choices wait. `passes` says
 * the checkpoint goes on by itself once nothing is open; `explained` is the
 * call "Ask me first" ends in. `closing` is what a details question keeps,
 * and `choice` what the answer lines read: its name and the options only
 * named. `shortened` is there only when the rich question had no room for the
 * whole explanation, and says how much of it is shown.
 *
 * Going past can approve the checkpoint, so a reply that got worse is the last
 * thing the rich question gives up: the other choices' names, the answers
 * given here and the explanation down to its first sentence give way before
 * it. The second and third such reply go before that sentence does. The
 * choice's leaning gives way before any of them, down to the way it names.
 */
export function choicePicker(checkpoint, profile, { choices, codex = false, advised = null, withheld = null, explanation = null, passes = false, past, explained, briefly = false }) {
  const rich = profile === 'rich';
  const shown = shownOf(checkpoint);
  const [{ choice, question, ways, leaning }, ...others] = choices;
  const asked = unmarked(questionShown(question));
  const options = ordered(shown);
  const on = options.filter(option => option.effect === 'continue');
  const goesOn = on.length === 1 && on[0].id !== checkpoint.directions?.roles.mark ? on[0] : null;
  // Why no way on is recommended is this question itself, so its consequence leaves that out.
  const does = goesOn === null ? '' : goesOn.consequence.replace(notRecommendedFor(shown.recommended.reason), '');
  const left = leftOpen(choices.length);
  const rows = [
    ...ways.map(way => ({ id: `${choice}/${way.id}`, title: rich ? way.way : unmarked(way.way), does: way.brings ? (rich ? way.brings : unmarked(way.brings)) : WAY_RECORDED, way: { choice, way: way.id } })),
    { id: `${choice}/ask-first`, title: 'Ask me first', does: ASK_FIRST, explained },
    ...(on.length === 0 ? [] : [goesOn === null
      ? { id: `${choice}/go-on`, title: 'Go on without choosing', does: whichWayOn(choices.length), asks_first: past }
      : { id: goesOn.id, title: 'Go on without choosing', does: `${sentencesFitted([does], DESCRIPTION_MAX - left.length - 1)} ${left}` }]),
  ].map(({ does: text, ...row }) => {
    const description = rich ? sentencesFitted([text], DESCRIPTION_MAX) : text;
    return { ...row, recommended: false, ...(rich ? { label: row.title, description } : { label: `${row.title} — ${description}` }) };
  });
  const places = codex ? CODEX_ASK.options : PICKER_SLOTS[profile];
  const named = [
    ...rows.slice(places),
    ...options.filter(option => option.effect === 'revise').map(option => ({
      id: option.id, title: option.label, ...answerFields(option, profile),
      // The round that asks no note sends its fixed one, as its own row does.
      ...(option.id === checkpoint.directions?.roles.more ? { option: option.id, revise_note: option.suggestions[0].note } : {}),
    })),
    ...options.filter(option => option.effect === 'stop').map(option => ({ id: option.id, title: option.label })),
  ];
  const titles = named.map(each => each.title);
  const also = codex
    ? [...(titles.length ? [`${NAMED_OPEN} ${titles.join('; ')}${CODEX_NAMED_CLOSE}`] : []), CODEX_DETAILS.brief].join('\n')
    : [titles.length ? `${NAMED_OPEN} ${titles.join(', ')}${NAMED_CLOSE}` : '', DETAILS_TYPED].filter(Boolean).join(' ');
  // The leaning is the first thing a crowded question gives up, down to the way it names.
  const leans = leaningSentence({ ways, leaning });
  const closingWith = line => [
    `Nothing is recommended: each way is an answer, and ${passes ? 'the run goes on by itself after it when nothing else is open' : 'this checkpoint is asked again after it'}.`,
    asked,
    ...(line === null ? [] : [unmarked(line)]),
    also,
  ].join('\n');
  const short = rich && leans !== null ? leaningSentence({ ways, leaning }, { brief: true }) : null;
  let closing = closingWith(briefly ? short : leans);
  const advice = advised === null ? null : options.find(option => option.id === advised.option);
  const picks = shown.picks ?? [];
  let chosen = chosenLines(shown);
  const suggested = [
    ...(advice ? [`The run suggests "${advice.label}"${advised.reason ? `: ${unmarked(advised.reason)}` : ''}`] : withheld ? [`The run recommends nothing here: ${unmarked(withheld.reason)}`] : []),
  ];
  let waiting = others.length ? [`${choices.length} choices are open and this is the first. Then: ${others.map(each => `"${unmarked(questionShown(each.question))}"`).join('; ')}`] : [];
  // Going on from this question can end the run's last approval, so it says how many choices were gone past already.
  // Going on from here answers the checkpoint, so it says too how many marked points are open, what was settled and what nobody has reviewed: they have no line of their own.
  const points = openRisks(shown).filter(risk => !risk.ways && !risk.went_past);
  const marks = firstAmong(marksOf(points));
  const told = [...(marks === '' ? [] : [`Open risks: ${points.length}${marks} under More details.`]), ...toldOf(shown).map(each => each.counted), ...settledLines(shown)];
  const size = lines => lines.reduce((sum, line) => sum + line.length + 1, 0);
  const roomLeft = () => QUESTION_MAX - closing.length - size([...chosen, ...suggested, ...waiting, ...told]);
  const explainedRoom = explanation === null ? 0 : 'About this choice: '.length + 1 + unmarked(explanation.replace(/\s+/g, ' ').trim()).length;
  // The replies that got worse, as many as a question lists, and the room they take.
  let worse = rich ? Math.min(newsOf(shown).worse, ASKED_CAP) : 0;
  const worseSize = () => (worse ? size(updatedLines(shown, worse, { sayWorse: true })) : 0);
  if (short !== null && roomLeft() < OPENING_ROOM + worseSize() + explainedRoom) closing = closingWith(short);
  // The other choices and the answers given are counted for a worse reply's sake, and wherever the question would pass its limit.
  const crowded = () => roomLeft() < (worse ? OPENING_ROOM + worseSize() : 0);
  if (waiting.length && crowded()) waiting = [`${choices.length} choices are open and this is the first; the others are under More details.`];
  if (chosen.length && crowded()) chosen = [`You answered ${chosen.length} ${chosen.length === 1 ? 'choice' : 'choices'} here already.`];
  let room = rich ? roomLeft() : Infinity;
  const about = [];
  let shortened = null;
  if (explanation !== null) {
    const label = 'About this choice: ';
    const whole = unmarked(explanation.replace(/\s+/g, ' ').trim());
    const spare = () => room - label.length - 1 - OPENING_ROOM - worseSize();
    while (worse > 1 && spare() < sentenceEnds(whole)[0]) worse -= 1;
    const fitted = wholeSentences(whole, Math.max(0, spare()));
    if (fitted !== whole) {
      // Cut inside its first sentence, the text ends on no sentence of its own.
      shortened = whole.startsWith(fitted) ? `${sentenceEnds(fitted).length} of the ${sentenceEnds(whole).length} sentences` : 'only the start of the first sentence';
    }
    about.push(`${label}${fitted}`);
    room -= size(about);
  }
  const opening = openingOf(shown, room - 1);
  // A line of the person's own change that is not done outlives the leaning's reason.
  if (short !== null && !briefly && undoneIn(shown, opening) < undoneIn(shown)) {
    const tighter = choicePicker(checkpoint, profile, { choices, codex, advised, withheld, explanation, passes, past, explained, briefly: true });
    if (undoneIn(shown, tighter.question.split('\n')) > undoneIn(shown, opening)) return tighter;
  }
  const drawn = [...opening, ...chosen, ...suggested, ...about, ...waiting, ...told, closing].join('\n');
  return {
    question: rich ? heldToLimit(drawn, closing) : drawn,
    options: rows.slice(0, places),
    details: 'typed',
    closing,
    choice: { name: choice, named, ...(others.length ? { more: true } : {}) },
    ...(shortened === null ? {} : { shortened }),
  };
}

/**
 * *Done*, *Found*, the replies to a change and *Review* as the checkpoint's own
 * question opens with them, cut as it cuts them, within `room` characters:
 * with as many of the replies that got worse as fit, up to `ASKED_CAP`.
 */
function openingOf({ headline, closed, review, asked, asked_more }, room) {
  const bare = { headline, review, asked, asked_more, closed: (closed ?? []).map(({ stories, ...each }) => each), options: [], next: null };
  const next = `Next: ${nextText(null)}`;
  const within = room + next.length + 1;
  const draw = least => (room === Infinity ? glance(bare, { companion: 'name', budget: Infinity, least }) : fittedQuestion(bare, within, least));
  let least = Math.min(newsOf(bare).worse, ASKED_CAP);
  let lines = draw(least);
  while (least > 0 && lines.join('\n').length > within) {
    least -= 1;
    lines = draw(least);
  }
  return lines.filter(line => line !== next);
}

/** `text` within `max` characters, its later sentences dropped, the first cut at a word only when it alone runs past them. */
function wholeSentences(text, max) {
  if (text.length <= max) return text;
  // Read off the whole text, so a stop at the cut is an end only where a space follows it.
  const end = sentenceEnds(text).filter(at => at <= max).at(-1);
  return end === undefined ? clip(text, max) : text.slice(0, end);
}

/** Where each sentence of `text` ends, the last one at its end whether or not it closes. */
function sentenceEnds(text) {
  const ends = [...text.matchAll(/[.!?](?=\s)/g)].filter(end => !ABBREVIATION.test(text.slice(0, end.index))).map(end => end.index + 1);
  return [...ends, text.length];
}

// ---------------------------------------------------------------------------
// a marking gate's picker: the directions
// ---------------------------------------------------------------------------

/** The most directions the `rich` profile lists as rows; the rest are named. */
const RICH_DIRECTIONS = 3;

/** The words that open the line naming what has no row, and close it. */
const NAMED_OPEN = 'Also offered, not listed:';
const NAMED_CLOSE = '; name one to choose it.';

/** How that line closes on Codex, whose tool takes typed words as a note. */
const CODEX_NAMED_CLOSE = ' — choose None of the above and name one in its note to take it.';

/**
 * The picker of a gate whose continue takes a mark (`checkpoint.directions`,
 * the declared block with the spent rounds dropped from its `roles`): one row
 * a direction, in place of the bare continue. `profile` is `rich` or
 * `plain`. `texts` are the fixed words the areas module holds, handed in so
 * this module imports nothing of it: `more_note`, `clickable_line`,
 * `clickable_other_line`, `comment_line`, `ceiling_line`, `clickable(title)` (a row's label) and
 * `clickable_note(direction)` (the note its revise sends); `spent` says the
 * gate reached its revise ceiling.
 *
 * Every form puts the directions first, the recommended one first, then any
 * "Make <title> clickable", "Stop here" or More details row it gives, then the
 * `more` option last while the gate has revises left. An option the verdict
 * recommends that is none of those — a stop, a settling revise — keeps a row
 * of its own in the last direction slot, and the direction it displaces is
 * named. `rich` lists at most three directions in its four slots and names the
 * rest, with "Stop here", in one line; `plain` lists every row. No clickable
 * row is offered for a direction that has its page already. The clickable
 * and comment lines follow the ask while those rounds are offered, the ceiling
 * line once the gate has none left.
 *
 * A direction row's id is `<marking option>/<direction id>` and carries the
 * mark it records; a clickable row's is `<clickable option>/<direction id>`
 * and carries its note, as the `more` row does: neither asks a note. The
 * picker's `directions` holds what the answer lines read: the marking roles,
 * the version, the rows named in the question (`named`), the slugs of each
 * direction's screens and the clickable note's pattern.
 *
 * A revise `texts.reopens` names — one whose re-run reaches a checkpoint this
 * run skipped, so the only way back to a step nobody was asked about — keeps a
 * row of its own in the `rich` profile as the recommended option does, taken
 * from the direction rows before they are sized: the directions that no longer
 * fit are named.
 *
 * No two rows share a label: a direction whose title another row already
 * shows is told apart by its id (`rowTitles`). A plain row also carries its
 * label's two parts, `title` and `line`, which the hosts' forms take apart.
 */
export function directionPicker(checkpoint, profile, texts) {
  const block = checkpoint.directions;
  const { roles } = block;
  const shown = shownOf(checkpoint);
  const rich = profile === 'rich';
  const byId = new Map(shown.options.map(option => [option.id, option]));
  const marking = byId.get(roles.mark) ?? null;
  const more = roles.more ? byId.get(roles.more) ?? null : null;
  const clickable = roles.clickable ? byId.get(roles.clickable) ?? null : null;
  const turns = new Set([roles.mark, roles.more, roles.clickable, roles.comment].filter(Boolean));
  const others = shown.options.filter(option => !turns.has(option.id));
  // A recommended option the direction rows and the more row do not stand for keeps a row of its own.
  const kept = shown.options.find(option => option.recommended && option.id !== roles.mark && option.id !== roles.more) ?? null;
  // A revise back past a skipped checkpoint keeps a row too, unless it is the one kept already.
  const reopening = others.filter(option => option !== kept && option.effect === 'revise' && (texts.reopens ?? []).includes(option.id));
  const stop = others.find(option => option.effect === 'stop') ?? null;
  const marked = marking?.recommended === true;
  // Where nothing is recommended the question says why, and no row argues for its direction.
  const nothing = nothingRecommended(shown, WHY_NOT_MAX);
  const list = nothing === '' ? shown.directions.list : shown.directions.list.map(({ reason: _reason, ...each }) => each);
  const leaves = leavesBeside(shown);
  const titles = rowTitles(list, [...shown.options.map(option => option.label), DETAILS_LABEL], texts.clickable);

  const directionRow = direction => ({
    id: `${roles.mark}/${direction.id}`,
    option: roles.mark,
    label: markedLabel(rich ? titles.get(direction.id) : `${titles.get(direction.id)} — ${plainLine(direction, leaves)}`, marked && direction.recommended === true),
    ...(rich ? { description: directionText(direction, leaves) } : { title: titles.get(direction.id), line: plainLine(direction, leaves) }),
    recommended: marked && direction.recommended === true,
    mark: { version: block.version, direction: direction.id },
  });
  const reviseRow = (option, id, label, note) => ({
    id,
    option: option.id,
    label: rich ? markedLabel(label, option.recommended) : markedLabel(`${label} — ${reviseText(option)}`, option.recommended),
    ...(rich ? { description: sentenceOf(reviseText(option)) } : { title: label, line: reviseText(option) }),
    recommended: option.recommended === true,
    revise_note: note,
  });
  const clickableRow = direction => reviseRow({ ...clickable, recommended: false }, `${roles.clickable}/${direction.id}`, texts.clickable(titles.get(direction.id)), texts.clickable_note(direction));
  const ownRow = option => ({
    id: option.id,
    label: markedLabel(rich ? approvingLabel(shown, option) : plainTitle(shown, option), option.recommended),
    ...(rich ? { description: describedText(shown, option) } : { title: option.label, line: plainTitle(shown, option).slice(option.label.length).replace(/^ — /, '') }),
    recommended: option.recommended === true,
    effect: option.effect,
    ...answerFields(option, profile),
  });
  const detailsRow = { id: MORE_DETAILS_ID, label: DETAILS_LABEL, recommended: false, details: true, ...(rich ? { description: RICH_DETAILS_DESCRIPTION } : {}) };
  const moreRow = more ? [reviseRow(more, more.id, more.label, texts.more_note)] : [];
  // The directions a clickable row is offered for: the ones that move, else the recommended one, less those with a page already.
  const moving = list.filter(direction => direction.moves === true);
  const clickableFor = clickable ? (moving.length ? moving : list.filter(direction => direction.recommended === true).slice(0, 1)).filter(direction => !direction.clickable) : [];

  const lines = [
    ...(clickable ? [list.some(direction => direction.clickable) ? texts.clickable_other_line : texts.clickable_line] : []),
    ...(roles.comment ? [texts.comment_line] : []),
    ...(texts.spent ? [texts.ceiling_line] : []),
  ];
  // The person's remarks kept on the open gate: the question asked again says so.
  const remarked = remarkLine(texts.remarks ?? []);
  const screens = list.filter(direction => direction.screens).map(direction => ({ id: direction.id, slugs: direction.screens.map(each => each.slug) }));
  const data = { roles, version: block.version, screens, clickable_note: texts.clickable_note({ id: '<direction id>', title: '<direction title>' }), named: [] };

  if (!rich) {
    const rows = [
      ...list.map(directionRow),
      ...clickableFor.map(clickableRow),
      ...(stop ? [ownRow(stop)] : []),
      ...others.filter(option => option !== stop).map(ownRow),
      ...(kept && !others.includes(kept) ? [ownRow(kept)] : []),
      detailsRow,
      ...moreRow,
    ];
    const question = [...glance(shown, { companion: 'name', lines: Infinity, budget: Infinity }), ...(remarked ? [remarked] : []), ...(nothing ? [nothing] : []), shown.ask, ...lines].join('\n');
    return { question, options: rows, details: 'option', directions: data };
  }

  const slots = PICKER_SLOTS.rich;
  const reserved = moreRow.length + (kept ? 1 : 0) + reopening.length;
  const shownDirections = list.slice(0, Math.max(1, Math.min(RICH_DIRECTIONS, slots - reserved)));
  let room = slots - shownDirections.length - reserved;
  const middle = [];
  if (clickableFor.length && room > 0) {
    middle.push(clickableRow(clickableFor[0]));
    room -= 1;
  }
  middle.push(...reopening.map(ownRow));
  if (kept) middle.push(ownRow(kept));
  else if (texts.spent && stop && room > 0) {
    middle.push(ownRow(stop));
    room -= 1;
  }
  const details = room > 0;
  const rows = [...shownDirections.map(directionRow), ...middle, ...(details ? [detailsRow] : []), ...moreRow];
  const listed = new Set(rows.map(row => row.option ?? row.id));
  const unlisted = list.filter(direction => !shownDirections.includes(direction));
  const unlistedOwn = others.filter(option => !listed.has(option.id));
  data.named = [
    ...unlisted.map(direction => ({ label: titles.get(direction.id), option: roles.mark, mark: { version: block.version, direction: direction.id } })),
    ...unlistedOwn.map(option => ({ label: option.label, option: option.id, effect: option.effect })),
  ];
  const named = data.named.length ? `${NAMED_OPEN} ${data.named.map(each => each.label).join(', ')}${NAMED_CLOSE}` : '';
  const closing = [nothing, [remarked, shown.ask, details ? '' : DETAILS_TYPED, named, ...lines].filter(Boolean).join(' ')].filter(Boolean).join('\n');
  const question = heldToLimit([...fittedQuestion(shown, QUESTION_MAX - closing.length - 1), closing].join('\n'), closing);
  return { question, options: rows, details: details ? 'option' : 'typed', directions: data };
}

/** The label of the row that asks for the full brief. */
const DETAILS_LABEL = 'More details';

/** The longest remark a kept line quotes. */
const REMARK_QUOTED_MAX = 80;

/**
 * The line a direction question opens its ask with while the gate holds the
 * person's remarks, so a question asked again after one shows it was kept:
 * the latest quoted when it is one short line, and where the remarks go.
 * Nothing is said about what they will change. Empty with no remark.
 */
export function remarkLine(remarks) {
  const words = remarks.filter(each => typeof each === 'string' && each.trim() !== '').map(each => each.trim());
  if (words.length === 0) return '';
  const latest = words.at(-1);
  const quoted = latest.length <= REMARK_QUOTED_MAX && !/[\r\n]/.test(latest) ? `“${latest.replace(/"/g, "'")}”` : null;
  if (words.length === 1) {
    return `Your remark is kept${quoted ? `: ${quoted}` : ''}. It goes into the brief with the direction you choose.`;
  }
  return `Your ${words.length} remarks are kept${quoted ? `, the latest ${quoted}` : ''}. They go into the brief with the direction you choose.`;
}

/**
 * Each direction's title as its rows show it, by id: its own, unless another
 * direction or one of `reserved`, the labels of the other rows, reads the
 * same — then its id goes after it. A host maps the label picked back to one
 * row, so two rows reading alike would record the wrong one.
 * `clickable(title)` is the label of a direction's clickable row.
 */
function rowTitles(list, reserved, clickable) {
  const key = label => unrecommended(label).trim().toLowerCase();
  const labels = (title, direction) => [title, clickable(title), `${title} — ${direction.line}`].map(key);
  const count = title => list.filter(each => key(each.title) === key(title)).length;
  const taken = new Set(reserved.map(key));
  const titles = new Map();
  for (const direction of list) {
    const told = title => `${title} (direction ${direction.id})`;
    let title = count(direction.title) > 1 ? told(direction.title) : direction.title;
    while (labels(title, direction).some(label => taken.has(label))) title = told(title);
    for (const label of labels(title, direction)) taken.add(label);
    titles.set(direction.id, title);
  }
  return titles;
}

/** Why the direction is the recommended one, as a sentence of its own; '' for any other, or with no reason. */
function whyRecommended(direction) {
  return direction.recommended === true && typeof direction.reason === 'string' && direction.reason.trim() !== ''
    ? `${WHY_RECOMMENDED}${sentenceOf(direction.reason)}` : '';
}

/** A direction's line on the labels-only picker, how many screens it was drawn as, what going on `leaves` open, then the recommended one's reason. */
function plainLine(direction, leaves = '') {
  const why = whyRecommended(direction);
  const count = direction.screens?.length ?? 0;
  const drawn = count ? `${count} ${count === 1 ? 'screen' : 'screens'}.` : '';
  return why === '' && drawn === '' && leaves === '' ? direction.line : [sentenceOf(direction.line), drawn, leaves, why].filter(Boolean).join(' ');
}

/** The room a recommended direction's own words keep in its description, however long its reason runs. */
const DIRECTION_WORDS = 100;

/**
 * A direction's description on the picker with descriptions: its line, how
 * many screens it was drawn as, then the recommended one's reason. The line
 * gives way to the other two, whole sentences first, so every drawn
 * direction's row has its count. What going on `leaves` open stands ahead of
 * the reason, and only where nothing else has to give way for it.
 */
function directionText(direction, leaves = '') {
  const reason = whyRecommended(direction);
  const count = direction.screens?.length ?? 0;
  const drawn = count ? `${count} ${count === 1 ? 'screen' : 'screens'}.` : '';
  const whole = [sentenceOf(direction.line), drawn, leaves, reason].filter(Boolean).join(' ');
  if (leaves !== '' && whole.length <= DESCRIPTION_MAX) return whole;
  if (reason !== '') {
    const kept = drawn ? drawn.length + 1 : 0;
    const why = clip(reason, DESCRIPTION_MAX - DIRECTION_WORDS - 1 - kept);
    const room = DESCRIPTION_MAX - why.length - 1 - kept;
    const line = sentenceOf(direction.line);
    const ends = [...line.matchAll(/[.!?](?=\s|$)/g)].filter(end => end.index < room && !ABBREVIATION.test(line.slice(0, end.index)));
    return [ends.length ? line.slice(0, ends.at(-1).index + 1) : clip(line, room), drawn, why].filter(Boolean).join(' ');
  }
  const line = sentencesFitted([sentenceOf(direction.line)], DESCRIPTION_MAX - (drawn ? drawn.length + 1 : 0));
  return [line, drawn].filter(Boolean).join(' ');
}

/** What a drawing round leads to, its outcome; one asked with no note sends it back and asks again. */
function reviseText(option) {
  return option.outcome ?? OUTCOMES.round;
}

/**
 * A labels-only row of a direction picker as the hosts' question tools take
 * it: the label its `title`, the description its `line`, the first letter
 * raised. The joined label is never split, since a title may hold a dash.
 */
function splitRow(row) {
  return { row, label: unrecommended(row.title), description: `${row.line.charAt(0).toUpperCase()}${row.line.slice(1)}`, recommended: row.recommended === true };
}

/** The bare label of a row a host's call did not list: a direction picker's `title`, else the part of its label before the dash. */
function bareLabel(row) {
  return unrecommended(row.title ?? unrecommended(row.label).split(' — ')[0]);
}

/**
 * A direction picker on Codex's question tool, its three options in the
 * plain profile's order and never re-ranked: two directions, then the `more`
 * row while revises are left. With one direction its clickable row takes the
 * second slot; at the ceiling the directions fill the slots and a stop the
 * room left. An option the verdict recommends that is none of those takes the
 * last direction slot. Every other direction and the stop are named in the
 * question for None of the above's note, which also carries the typed words.
 */
function codexDirectionForm({ question, header, options, directions }) {
  const rows = options.filter(option => !option.details).map(splitRow);
  const more = rows.find(each => each.row.id === directions.roles.more) ?? null;
  const marks = rows.filter(each => each.row.mark);
  const clickables = rows.filter(each => each.row.revise_note && each !== more);
  const others = rows.filter(each => !each.row.mark && !each.row.revise_note);
  const kept = others.find(each => each.recommended) ?? null;
  const room = CODEX_ASK.options - (more ? 1 : 0);
  let listed;
  if (kept) listed = [...marks.slice(0, Math.max(1, room - 1)), kept];
  else if (marks.length === 1 && clickables.length && room >= 2) listed = [marks[0], clickables[0]];
  else listed = marks.slice(0, room);
  for (const each of others) if (listed.length < room && !listed.includes(each) && each.row.effect === 'stop') listed.push(each);
  listed = [...listed.slice(0, room), ...(more ? [more] : [])];
  const rest = [...marks, ...others].filter(each => !listed.includes(each));
  const named = rest.length ? [`${NAMED_OPEN} ${rest.map(each => each.label).join('; ')}${CODEX_NAMED_CLOSE}`] : [];
  const lines = options.some(option => option.details) ? [CODEX_DETAILS.brief] : [];
  return {
    call: {
      questions: [{
        id: FORM_PROPERTY,
        header: codexHeader(header),
        question: [question, ...named, ...lines].join('\n'),
        options: listed.map(each => ({ label: markedLabel(each.label, each.recommended), description: each.description || each.label })),
      }],
    },
    labels: { [FORM_PROPERTY]: Object.fromEntries(listed.map(each => [each.label, each.row.id])) },
  };
}

/**
 * A direction picker on the Antigravity CLI's question tool: every row in the
 * plain profile's order, More details among them and never an answer, each
 * description in the question's text.
 */
function agyDirectionForm({ question, options }) {
  const rows = options.map(option => (option.details ? { row: option, label: option.label, description: '', recommended: false } : splitRow(option)));
  const described = rows.filter(each => each.description).map(each => `- ${each.label}: ${each.description}`);
  return {
    call: { questions: [{ question: [question, ...described].join('\n'), options: rows.map(each => markedLabel(each.label, each.recommended)), is_multi_select: false }] },
    labels: { A1: { question: FORM_PROPERTY, multi: false, labels: Object.fromEntries(rows.filter(each => !each.row.details).map(each => [each.label, each.row.id])) } },
  };
}

/** A direction picker on opencode's question tool: every row in the plain profile's order, More details still an option. */
function opencodeDirectionForm({ question, header, options }) {
  const rows = options.map(option => (option.details ? { row: option, label: unrecommended(option.label), description: DETAILS_DESCRIPTION, recommended: false } : splitRow(option)));
  return {
    call: {
      questions: [{
        header: opencodeHeader(header),
        question,
        options: rows.map(each => ({ label: markedLabel(each.label, each.recommended), description: each.description || each.label })),
        multiple: false,
      }],
    },
    labels: [{ id: FORM_PROPERTY, labels: Object.fromEntries(rows.map(each => [each.label, each.row.id])) }],
  };
}

/** A marking continue's answer as the patch `write-state --next` takes: the gate completed, the option and its mark. */
export function markPatch(gate, option, mark) {
  const node = JSON.stringify(gate);
  return `{"nodes": {${node}: {"status": "completed"}}, "node_summaries": {${node}: {"decisions": [{"option": ${JSON.stringify(option)}, "mark": ${JSON.stringify(mark)}}]}}}`;
}

/** What a drawing row's answer sends: its option through `gate-revise`, with its fixed note and no note asked. */
function reviseLine(option, note) {
  return `record it through gate-revise --option=${option} with the patch file holding ${JSON.stringify({ note })}; no note is asked`;
}

/**
 * The answer lines of the rows a `rich` direction picker named in its question
 * and gave no row: a direction records its mark, a stop or continue its
 * answer. A revise named there has no line: it is asked from its own row.
 */
function namedLines(directions, gate) {
  return (directions?.named ?? []).flatMap(each => {
    const answer = `answer named ${JSON.stringify(each.label)}:`;
    if (each.asks_first) return [`${answer} ${asksFirstLine(each.asks_first)}`];
    if (each.mark) return [`${answer} record its mark through write-state --next: ${markPatch(gate, each.option, each.mark)}`];
    if (each.effect === 'revise') return [];
    return [`${answer} record it through write-state --next: ${answerPatch(gate, each.option)}`];
  });
}

/**
 * How a direction picker reads words typed in place of a row, in the order
 * they are tried, from the picker's `directions`: a direction's name is its
 * mark; with the word clickable, the clickable round for it; with words naming
 * one of its screens, its mark with one pin; words naming a screen alone, the
 * comment round with those words as its note; anything else a remark, written
 * to the gate with no status change, and the gate asked again.
 */
function typedReading(directions, gate) {
  const { roles } = directions;
  const ids = (directions.screens ?? []).map(each => `${each.id}: ${each.slugs.join(', ')}`).join('; ');
  const parts = [`a direction's name, listed or not, records its mark as that direction's line does, the version ${directions.version === null ? 'null' : directions.version} and that direction's id`];
  if (roles.clickable) parts.push(`the word clickable with a direction's name is the clickable round for it: gate-revise --option=${roles.clickable} with the note ${directions.clickable_note}, no note asked`);
  if (directions.version !== null && ids) parts.push(`a direction's name with words naming one of its screens is its mark with one pin under mark.pins, the screen's slug as screen and the person's words as words (the screens by direction — ${ids})`);
  if (roles.comment) parts.push(`words naming a screen alone are the comment round: gate-revise --option=${roles.comment} with the person's words as the note`);
  parts.push(`anything else is a remark: one decision item on ${gate} through write-state, the person's words as its decision and remark: true, no status written, then ask again from the ask again: line, whose question says the remark is kept`);
  return parts.join('; ');
}

// ---------------------------------------------------------------------------
// the driven request
// ---------------------------------------------------------------------------

/**
 * The gate request a driver suspends on, whole: the question is the ask; the
 * options carry their labels, what each does, the recommendation and a revise's
 * suggestions; `context.summary` is the one-line form older readers take and
 * must keep getting; `context.artifacts` the files to review, then the
 * checkpoint's `more_artifacts`; and
 * `context.checkpoint` the object itself, kept with the request so the gate's
 * history shows what was asked. `evidence`, when the checkpoint names any, repeats the files its
 * recommendation rests on, and `gate_kind`, when the definition declares one,
 * the kind of checkpoint the gate is. The writer adds the version, the time asked and
 * the empty answer — a caller that sent them would be refused.
 *
 * `reask` is the revise option an earlier request was answered with but no
 * note: the same gate is asked again, every option still offered, and the
 * question opens with a sentence saying that revise needs one.
 *
 * `said` holds what a gate's brief read for a driver: `choices`, the product
 * choices still open, absent from the request when there is none.
 */
export function requestOf(checkpoint, summary, reask = null, said = {}) {
  return {
    node: checkpoint.node,
    kind: checkpoint.kind,
    ...(checkpoint.gate_kind ? { gate_kind: checkpoint.gate_kind } : {}),
    // The full suite owed to the project's CI, or no tests to run, opens the question, which no cut reaches.
    question: flowLine([reask === null ? '' : reaskLine(reask), ...(checkpoint.check_notes ?? []), suiteLine(checkpoint), checkpoint.ask].filter(Boolean).join(' ')),
    ...(said.choices?.length ? { choices: said.choices } : {}),
    ...(checkpoint.asked?.length ? { asked: checkpoint.asked, ...(checkpoint.asked_more ? { asked_more: checkpoint.asked_more } : {}) } : {}),
    ...(checkpoint.asked_earlier?.length ? { asked_earlier: checkpoint.asked_earlier } : {}),
    context: {
      summary,
      artifacts: [...(checkpoint.review ?? []).map(each => each.path), ...(checkpoint.more_artifacts ?? [])],
      checkpoint,
    },
    options: ordered(checkpoint).map(option => ({
      id: option.id,
      label: option.label,
      effect: option.effect,
      description: option.consequence,
      ...(option.recommended ? { recommended: true } : {}),
      // A request suggestion is the gate contract's `{label, note, recommended}`:
      // the note already carries the concern and the change, so the picker's
      // `description` stays in session and a contract reader refuses no key.
      ...(option.effect === 'revise'
        ? {
          note: true,
          suggestions: (option.suggestions ?? []).map(suggestion => pick(suggestion, keysOf(REQUEST_SUGGESTION))),
        }
        : {}),
    })),
    multi_select: false,
    ...(Array.isArray(checkpoint.evidence) && checkpoint.evidence.length ? { evidence: checkpoint.evidence } : {}),
    // A marking gate's directions: what a driver reads to give the mark.
    ...(checkpoint.directions ? { directions: checkpoint.directions } : {}),
  };
}

/** `object`'s `keys`, in that order, each one it holds — an undefined value left out, as JSON leaves it. */
function pick(object, keys) {
  return Object.fromEntries(keys.filter(key => object[key] !== undefined).map(key => [key, object[key]]));
}

/**
 * The sentence a re-asked request opens with: the revise needs a note. The
 * option is named in typographic quotes: the question is one flow-safe line.
 */
function reaskLine(option) {
  return `“${option.label}” needs a note saying what should change. Choose it again with one, or choose another option.`;
}

/**
 * `text` as a driven request carries it: one line, no ASCII double quote. A
 * driver writes the request's question as a flow scalar, which refuses both,
 * so every line break folds to a space and every `"` becomes `'`, as the
 * one-line summary beside it does.
 */
export function flowLine(text) {
  return String(text).replace(/\s*[\r\n]+\s*/g, ' ').replace(/"/g, "'").trim();
}
