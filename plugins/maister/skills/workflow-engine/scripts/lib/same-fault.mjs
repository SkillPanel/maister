/**
 * Whether two findings are one fault, for the merge (`findings-merge.mjs`).
 *
 * Why this module exists. The merge used to go by kind and place alone: one
 * kind of fault within ten lines was one fault. So a different fault beside
 * another was folded into it and left the list, and one fault two reviewers
 * filed under two kinds, or at two places, stood twice. Here the words are
 * read too, and wherever they leave a doubt both findings stay: a double costs
 * a second look, a lost fault costs the fault.
 *
 * How alike two findings are is the share of words they have in common, from
 * 0 to 1, over title, evidence and suggested fix, without filler words. It
 * compares words, never meaning. The two bounds were read off recorded
 * verifications: of one kind at one place, different faults reached 0.32 and
 * the same fault, but for one, began at 0.41.
 *
 *   one kind, one place     alike by `ALIKE`
 *   two kinds, one place    alike by `SURE`, titles too: only between what was
 *                           asked for (delivery, docs, tests) and how the code
 *                           behaves (correctness, security, resilience,
 *                           performance). A simplicity or standards finding
 *                           asks for another repair, and a failing test is the
 *                           test suite's own
 *   another place           the same, for one kind too, and one of the two
 *                           names the other's file and line. With more than
 *                           one finding it could be, it is none of them
 *   an earlier cycle        one kind and one place, and alike by `SURE`, or
 *                           with the same title and alike in the rest: here
 *                           the new words take the old ones' place
 *
 * A finding with no line has its title for a place. Pure functions, no
 * imports.
 */

/** Categories that describe one kind of defect. */
const FAMILIES = {
  delivery: 'delivery', docs: 'delivery', tests: 'delivery',
  correctness: 'code', security: 'code', resilience: 'code', performance: 'code',
  simplicity: 'simplicity',
  standards: 'standards',
};

/** The two families one fault is filed under by two reviewers. */
const CROSSING = new Set(['delivery', 'code']);

/** How far apart two findings' lines may lie and still be one place. */
const NEAR_LINES = 10;

/** How alike two findings of one kind at one place are, at least, when they are one fault. */
const ALIKE = 0.35;

/** How alike all their words, and their titles, are where kind, place or cycle differ. */
const SURE = { all: 0.5, title: 0.3 };

/** How alike the rest is, at least, for one title to mean one fault: a general one heads many. */
const REST = 0.3;

const TEST_SUITE = 'test-suite';

/** What the merge itself says in a finding's evidence, which is no reviewer's word. */
export const MERGE_SAYS = 'merge: ';

const FILLER = new Set(('about after all also and any are because been before being both but can cannot could did does done each '
  + 'every for from had has have her here him his how into its may more most must not now off one only other our out over own same '
  + 'she should since some still such than that the their them then there these they this those through too two under until very '
  + 'was were what when where which while who whose why will with without would you your').split(' '));

export function familyOf(category) {
  return FAMILIES[category] ?? category;
}

export function rangeOf(location) {
  const start = location.line;
  const end = Number.isInteger(location.end_line) && location.end_line >= start ? location.end_line : start;
  return [start, end];
}

/**
 * The cluster of this cycle's `clusters` that `finding` is one fault with, or
 * undefined. Each cluster holds its first finding as `first`; `reported` is
 * every finding of the cycle, which shows whether another of the same reviewer
 * could be the partner at another place.
 */
export function clusterOf(finding, clusters, reported) {
  const here = clusters.filter(({ first }) => atOnePlace(finding, first)
    && (familyOf(finding.category) === familyOf(first.category) ? alike(finding, first) >= ALIKE : crossing(finding, first) && sure(finding, first)));
  if (here.length) return mostAlike(finding, here, cluster => cluster.first);
  const titled = clusters.find(({ first }) => titledAlike(finding, first));
  if (titled !== undefined) return titled;
  const elsewhere = (one, other) => !atOnePlace(one, other) && crossing(one, other) && (names(one, other) || names(other, one)) && sure(one, other);
  const away = clusters.filter(({ first }) => elsewhere(finding, first));
  if (away.length !== 1) return undefined;
  const reviewer = reviewerOf(finding);
  return reported.filter(each => reviewerOf(each) === reviewer && elsewhere(each, away[0].first)).length === 1 ? away[0] : undefined;
}

/** The one of an earlier cycle's findings `earlier` that `finding` reports again, or undefined. */
export function reportedBefore(finding, earlier) {
  return mostAlike(finding, earlier.filter(old => titledAlike(finding, old)
    || (sameSpot(finding, old) && (voices(old).some(voice => sure(finding, voice)) || (titleKey(finding) === titleKey(old) && restAlike(finding, old))))), old => old);
}

/** Whether two findings are of one kind at one place, whatever their words say. */
export function sameSpot(a, b) {
  return familyOf(a.category) === familyOf(b.category) && atOnePlace(a, b);
}

/**
 * What a joined finding keeps of `finding`, whose title and fix are not the
 * ones it shows: one line of evidence with the reviewer's title, grade, place
 * where it is another one, words and fix.
 */
export function toldBy(finding, home) {
  const { location } = finding;
  const place = location === null || atOnePlace(finding, home) ? '' : `, at ${location.path}${Number.isInteger(location.line) ? `:${location.line}` : ''}`;
  return [
    `${reviewerOf(finding)}: "${finding.title}" (${finding.severity}${place}).`,
    ...finding.evidence.map(said),
    ...(finding.suggestion === '' || finding.suggestion === home.suggestion ? [] : [`Suggested fix: ${finding.suggestion}`]),
  ].join(' ');
}

/** An earlier finding once per reviewer whose words it holds, so that two texts in one do not make either look different. */
const voices = old => (evidenceOf(old).length < 2 ? [old] : evidenceOf(old).map(line => ({ ...old, evidence: [line] })));

const reviewerOf = finding => finding.sources[0].reviewer;

/** A line of evidence without the reviewer's name before it. */
const said = line => String(line).replace(/^[a-z0-9-]+: /, '');

const evidenceOf = finding => (Array.isArray(finding.evidence) ? finding.evidence : []).filter(line => !String(line).startsWith(MERGE_SAYS)).map(said);
const restOf = finding => [...evidenceOf(finding), finding.suggestion ?? ''].join(' ');
const textOf = finding => `${finding.title} ${restOf(finding)}`;

const alike = (a, b) => shared(textOf(a), textOf(b));
const sure = (a, b) => alike(a, b) >= SURE.all && shared(a.title, b.title) >= SURE.title;

/** Whether two findings say the same beyond their titles; two that say nothing more have nothing that differs. */
const restAlike = (a, b) => (restOf(a).trim() === '' && restOf(b).trim() === '') || shared(restOf(a), restOf(b)) >= REST;

function crossing(a, b) {
  return [a, b].every(finding => CROSSING.has(familyOf(finding.category)) && reviewerOf(finding) !== TEST_SUITE);
}

const hasLine = finding => Number.isInteger(finding.location?.line);

function atOnePlace(a, b) {
  if (!hasLine(a) || !hasLine(b) || a.location.path !== b.location.path) return false;
  const [aStart, aEnd] = rangeOf(a.location);
  const [bStart, bEnd] = rangeOf(b.location);
  return Math.max(aStart, bStart) - Math.min(aEnd, bEnd) <= NEAR_LINES;
}

/** Whether two findings of one kind, not both with a line, share path and title and are alike in the rest. */
function titledAlike(a, b) {
  return familyOf(a.category) === familyOf(b.category) && !(hasLine(a) && hasLine(b))
    && (a.location?.path ?? null) === (b.location?.path ?? null) && titleKey(a) === titleKey(b) && restAlike(a, b);
}

/** Whether the words of `finding` name the file of `other` with a line at its place: `src/report.mjs:7`, or `report.mjs:7`. */
function names(finding, other) {
  if (!hasLine(other)) return false;
  const [start, end] = rangeOf(other.location);
  return [...textOf(finding).matchAll(/([^\s"'`(),;]+):(\d+)/g)].some(([, file, line]) => {
    const path = file.replace(/\\/g, '/').replace(/^(\.{0,2}\/)+/, '');
    return (other.location.path === path || other.location.path.endsWith(`/${path}`)) && Number(line) >= start - NEAR_LINES && Number(line) <= end + NEAR_LINES;
  });
}

function mostAlike(finding, candidates, of) {
  return candidates.map(each => ({ each, score: alike(finding, of(each)) })).sort((a, b) => b.score - a.score)[0]?.each;
}

function titleKey(finding) {
  return finding.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** The share of words two texts have in common, from 0 to 1. */
function shared(one, other) {
  const [a, b] = [wordsOf(one), wordsOf(other)];
  if (a.size === 0 || b.size === 0) return 0;
  return (2 * [...a].filter(word => b.has(word)).length) / (a.size + b.size);
}

/** The words that say what a text is about: names split where their case changes, endings off, fillers and numbers out. */
function wordsOf(text) {
  return new Set(text.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter(word => word.length > 2 && !FILLER.has(word) && !/^\d+$/.test(word)).map(word => word.replace(/(ing|ed|es|s)$/, '')));
}
