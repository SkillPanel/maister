/**
 * The design decisions' template: the page of `design-decisions.md`.
 *
 * It sits over the common page (`page.mjs`), which keeps the title, the line,
 * the summary card and the foot; the template gains a clause on the line,
 * replaces the tiles and puts its views where the sections would be, in this
 * order: the tiles; the ledger, one row per decision area; "The chosen
 * direction" as the document has it; one record per area; the trade-offs
 * accepted and the phase's risks by tag. Every section it has no view for
 * follows as written, in the document's order.
 *
 * The ledger and the records are drawn from the areas file beside the document
 * and the run's record, never from the markdown. Where either is missing the
 * one line "Shown as written: this view needs <what>." stands in their place.
 *
 * "The chosen direction" is drawn from the gate's recorded mark when
 * `run.design.mark` holds it (`markOf`'s answer with the direction's `title`,
 * `as_recommended` and `clickable` added): the title, the version or "written
 * as text", whether it was the recommended one, that a person marked it, a link to its
 * clickable page, the pins and the remarks. With no mark it is the document's own section as written.
 * The ledger and the records cover the rule areas only, never the direction
 * area.
 *
 * `run.design` carries what `pages.mjs` read for the template:
 *   {areas, warning, decisions, decisionAreas, tradeOffs, risks, choices,
 *    resources, midway, mark, exists, manifest}
 * `areas` is the areas file's list, or null with `warning` the reason
 * `loadAreas` gave; `decisions`, `decisionAreas`, `tradeOffs` and `risks` are
 * the writing phase's own lists; `choices` the run's open choices
 * (`runChoices`), where an area the step never answered is looked up by its
 * question: a pick shows as the area's answer and one gone past as "left open";
 * `resources` and `midway` the run's
 * `design_resources` and `midway_options`; `exists(path)` says whether a file
 * beside the document is on disk and `manifest(folder, version)` reads one
 * version's manifest, null when it cannot be read. Paths are from the folder
 * the document is in.
 */

import path from 'node:path';
import { escapeHtml } from '../../../mockup-studio/scripts/lib/render.mjs';
import { blocksHtml, inlineHtml } from './markdown.mjs';
import { labelFor, plainText, sameHeading, saysNone } from './page.mjs';
import { INVESTIGATE_FIRST_ID, QUESTION_PREFIX, ruleAreas } from './decision-areas.mjs';
import { attemptNumber, choiceKey, SOURCE_LABELS } from './items.mjs';

const DIRECTION = 'The chosen direction';
const NEEDS_AREAS = 'a current decision areas file beside the document';
const NEEDS_RECORD = "the run's record";

/** What a risk's tag is called, in the order the page lists them; `tradeoff` is the accepted trade-offs' own list. */
const TAGS = [
  ['open', 'open', 'warn'],
  ['stop', 'recommended stop', 'crit'],
  ['followup', 'follow-up', 'info'],
  ['later', 'left for later', 'info'],
  ['resolved', 'resolved', 'ok'],
];

const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth'];

const attr = value => escapeHtml(String(value));
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
/** A recorded answer without the "(Recommended)" mark an older picker put after an option's title. */
const unmarked = value => (typeof value === 'string' ? value.replace(/\s*\(recommended\)\s*$/i, '') : value);
const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const noLinks = options => ({ ...options, links: false });

/** The template for the design decisions. */
export function designDecisionsTemplate() {
  return {
    clause: () => 'answers as the run records them',
    compose,
  };
}

function compose({ summary, others, options, run, rowOf, summaryRow }) {
  const design = run && run.design ? run.design : null;
  const consumed = new Set(summary);
  const views = [];
  const rows = [];
  if (summaryRow) rows.push(summaryRow);

  const areas = design && Array.isArray(design.areas) ? ruleAreas(design.areas) : null;
  const states = areas ? areas.map(area => stateOf(area, design)) : [];

  // The ledger, and the records further down: both need the areas file and the record.
  if (areas) {
    views.push(ledgerHtml(areas, states, options));
    rows.push({ heading: { id: 'dd-decisions', text: 'The decisions' }, subs: [], count: areas.length });
  } else {
    const words = design ? NEEDS_AREAS : NEEDS_RECORD;
    views.push(`<h2 class="t-sect" id="dd-decisions">The decisions</h2>\n<p class="t-meta">Shown as written: this view needs ${escapeHtml(words)}.</p>`);
    rows.push({ heading: { id: 'dd-decisions', text: 'The decisions' }, subs: [] });
  }

  // The chosen direction: from the recorded mark when there is one, else as written, a preformatted block there being the picture.
  const direction = others.find(section => sameHeading(section.heading.text, DIRECTION));
  if (direction) consumed.add(direction);
  const mark = design && design.mark && typeof design.mark === 'object' ? design.mark : null;
  if (mark !== null) {
    views.push(markHtml(mark, options));
    rows.push({ heading: { id: 'dd-direction', text: DIRECTION }, subs: [] });
  } else if (direction) {
    views.push(blocksHtml([direction.heading, ...direction.blocks], options));
    rows.push(rowOf(direction));
  }

  if (areas) {
    const records = areas.map((area, at) => recordHtml(area, states[at], at + 1, design, run, options));
    views.push(`<h2 class="t-sect" id="dd-areas">The decision per area</h2>\n${records.join('\n')}`);
    rows.push({
      heading: { id: 'dd-areas', text: 'The decision per area' },
      subs: areas.map((area, at) => ({ id: `dd-area-${area.id}`, text: `${at + 1} ${area.area}` })),
      count: areas.length,
    });
  }

  // The trade-offs accepted, then the phase's other risks by tag.
  if (design) {
    const risks = risksHtml(design, options);
    if (risks) {
      views.push(risks.html);
      rows.push({ heading: { id: 'dd-risks', text: 'Trade-offs and risks' }, subs: [], count: risks.count });
    }
  }

  return { head: [], tiles: tilesOf(areas, states, design), views, consumed, rows };
}

// ---------------------------------------------------------------- one area

/**
 * What the record says of one area: its decisions in order of round, the
 * option chosen, who chose and how, the sketch, and the words the page needs.
 */
function stateOf(area, design) {
  const questionId = `${QUESTION_PREFIX}${area.id}`;
  // An area's answer is the step's declared question id followed by `-<area id>`: never a match on the ending alone.
  const given = design.decisions.filter(item => item.question_id === questionId);
  const attempt = Math.max(1, ...given.map(item => attemptNumber(item) ?? 1));
  const rounds = given
    .filter(item => (attemptNumber(item) ?? 1) === attempt)
    .map((item, at) => ({ item, at, round: Number.isInteger(Number(item.round)) && Number(item.round) > 0 ? Number(item.round) : 1 }))
    .sort((a, b) => a.round - b.round || a.at - b.at)
    .map(each => ({ ...each.item, round: each.round }));
  let last = rounds.length ? rounds.at(-1) : null;

  const entry = design.decisionAreas.find(each => same(each.area, area.id) || same(each.area, area.area)) ?? null;
  const approach = entry === null ? null : text(entry.chosen_approach);
  const investigating = item => item !== null && listOf(item.chosen).includes(INVESTIGATE_FIRST_ID);
  // With the step's own list, an unset `chosen_approach` is an area not decided yet; without it, an answer that is no check is a decision.
  let decided = entry !== null ? approach !== null : last !== null && !investigating(last);

  // An area the step never answered may have been asked as a choice: look it up by its question.
  const asked = decided ? null : (Array.isArray(design.choices) ? design.choices : []).find(each => choiceKey(each.question) === choiceKey(area.question)) ?? null;
  const leftOpen = asked !== null && asked.state === 'left-open';
  const picked = asked !== null && asked.state === 'answered' && text(asked.answer) !== null ? asked : null;
  if (picked !== null) {
    decided = true;
    last = { ...(picked.item ?? { by: 'operator' }), answer: picked.answer };
  }

  let option = null;
  if (decided) {
    const ids = last === null ? [] : listOf(last.chosen);
    option = area.alternatives.find(each => ids.includes(each.id)) ?? null;
    if (option === null && last !== null) {
      const words = text(last.answer) ?? text(last.decision);
      option = area.alternatives.find(each => [words, unmarked(words)].some(one => same(each.title, one) || same(each.id, one))) ?? null;
    }
    if (option === null && approach !== null) option = area.alternatives.find(each => same(each.id, approach) || same(each.title, approach)) ?? null;
  }
  const words = decided && option === null ? (last !== null ? text(last.answer) ?? text(last.decision) : approach) ?? approach : null;

  const midway = decided && option === null ? midwayOf(area, design) : null;
  const recommended = area.recommendation ? area.alternatives.find(each => each.id === area.recommendation.alternative) ?? null : null;
  let asRecommended = null;
  if (decided && recommended !== null) {
    if (last !== null && typeof last.as_recommended === 'boolean' && !investigating(last)) asRecommended = last.as_recommended;
    else asRecommended = option !== null && option.id === recommended.id;
  }

  let reason = null;
  if (decided) {
    if (option !== null && recommended !== null && option.id === recommended.id) reason = text(area.recommendation.reason);
    else if (last !== null) reason = text(last.rationale);
  }

  const sketch = decided ? sketchOf(area, option, midway, design) : null;
  return { entry, rounds, last, decided, leftOpen, option, words, midway, recommended, asRecommended, reason, sketch };
}

const listOf = value => (Array.isArray(value) ? value : []).filter(id => typeof id === 'string');

/** The latest option asked for midway for the area, or null. */
function midwayOf(area, design) {
  const found = design.midway.filter(each => each && typeof each.slug === 'string'
    && (same(each.area, area.id) || same(each.area, area.area) || each.slug.startsWith(`${area.id}-`)));
  return found.length ? found.at(-1) : null;
}

/** A version's number, for ordering `v002` after `v001`. */
const versionNumber = version => Number(String(version).replace(/^v/i, '')) || 0;

/**
 * The sketch of the chosen option, or of the option asked for midway:
 * `{slug, version, href, picture}`, or null when no version of the run holds
 * it. The slug is `<area id>-<option id>`, found in the latest version of
 * `design_resources` whose `screens` holds it; a midway option names its own
 * version.
 */
function sketchOf(area, option, midway, design) {
  const slug = option !== null ? `${area.id}-${option.id}` : midway ? midway.slug : null;
  if (slug === null) return null;
  if (option === null && midway && text(midway.version)) return drawn(slug, midway.version, design, design.mockups ?? 'mockups');
  const held = versionHolding(slug, design);
  return held === null ? null : drawn(slug, held.version, design, held.folder);
}

/** The latest version of `design_resources` that holds the screen `slug`, as `{version, folder}`, or null. */
function versionHolding(slug, design) {
  const entries = design.resources
    .filter(each => each && typeof each === 'object' && text(each.version) !== null)
    .sort((a, b) => versionNumber(b.version) - versionNumber(a.version));
  const names = screens => (Array.isArray(screens) ? screens : []).map(each => (typeof each === 'string' ? each : each && typeof each.slug === 'string' ? each.slug : null));
  for (const entry of entries) {
    if (names(entry.screens).includes(slug)) return { version: entry.version, folder: mockupsOf(entry, design) };
  }
  // An entry that lists no screens leaves the version's manifest to say.
  for (const entry of entries) {
    if (Array.isArray(entry.screens)) continue;
    const folder = mockupsOf(entry, design);
    const manifest = design.manifest(folder, entry.version);
    if (manifest && names(manifest.screens).includes(slug)) return { version: entry.version, folder };
  }
  return null;
}

/** The mockups folder, from the folder the document is in: from an entry's own path when it has one, else `mockups`. */
function mockupsOf(entry, design) {
  const own = entry && typeof entry.path === 'string' ? /^(.*)\/versions\/[^/]+\//.exec(entry.path.replace(/\\/g, '/')) : null;
  const run = design.root ?? null;
  if (own && run !== null) return path.posix.relative(run, own[1]) || '.';
  return design.mockups ?? 'mockups';
}

/** The sketch as the page shows it: the link, where the viewer or the screen's page is on disk, and a picture where the manifest declares one. */
function drawn(slug, version, design, folder) {
  const viewer = `${folder}/index.html`;
  const page = `${folder}/versions/${version}/${slug}.html`;
  let href = null;
  if (design.exists(viewer)) href = `${viewer}#${encodeURIComponent(version)}/${encodeURIComponent(slug)}`;
  else if (design.exists(page)) href = page;
  let picture = null;
  const manifest = design.manifest(folder, version);
  const screen = manifest && Array.isArray(manifest.screens) ? manifest.screens.find(each => each && each.slug === slug) : null;
  const capture = screen && Array.isArray(screen.captures) ? screen.captures.find(each => each && typeof each.file === 'string') : null;
  if (capture) {
    const file = `${folder}/versions/${version}/${capture.file}`;
    if (!capture.file.startsWith('/') && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(capture.file) && !capture.file.split('/').includes('..') && design.exists(file)) picture = file;
  }
  return { slug, version, href, picture };
}

/**
 * Who chose: "a person", whoever gave or relayed the answer, else the source's
 * label, so the page tells a person's choice from the run's own. It names nobody
 * and never says "you": others open the file too, and did not choose. The name
 * stays in the run's record.
 */
function whoWords(item) {
  if (item === null || !Object.hasOwn(SOURCE_LABELS, item.by)) return null;
  if (item.by !== 'operator') return SOURCE_LABELS[item.by];
  return item.via === undefined || item.via === 'terminal' ? 'a person, in the terminal' : 'a person';
}

// ---------------------------------------------------------------- the views

function tilesOf(areas, states, design) {
  const tiles = [];
  if (areas) {
    const decided = states.filter(state => state.decided).length;
    // The direction is the first choice the person made, so it is counted with the rules.
    const taken = [design?.mark?.as_recommended ?? null, ...states.map(state => state.asRecommended)];
    const asked = taken.filter(each => each === true).length;
    const not = taken.filter(each => each === false).length;
    const considered = areas.reduce((sum, area) => sum + area.alternatives.length, 0);
    tiles.push([areas.length, labelFor(areas.length, 'area', 'areas'), 'dd-decisions']);
    if (decided) tiles.push([decided, labelFor(decided, 'area decided', 'areas decided'), 'dd-areas']);
    if (asked + not) tiles.push([asked, `${labelFor(asked, 'answer', 'answers')} as recommended · ${not} not`, 'dd-decisions']);
    tiles.push([considered, labelFor(considered, 'alternative considered', 'alternatives considered'), 'dd-areas']);
  }
  if (design) {
    const accepted = acceptedOf(design).length;
    if (accepted) tiles.push([accepted, labelFor(accepted, 'trade-off accepted', 'trade-offs accepted'), 'dd-risks']);
  }
  if (!tiles.length) return null;
  const cell = ([count, label, id]) => `<a href="#${attr(id)}"><b>${count}</b>${escapeHtml(label)}</a>`;
  return `<div class="doc-tiles">${tiles.map(cell).join('')}</div>`;
}

function ledgerHtml(areas, states, options) {
  const rows = areas.map((area, at) => {
    const state = states[at];
    const labels = [];
    let second;
    if (!state.decided) {
      second = `<span>${state.leftOpen ? 'left open' : 'not chosen yet'}</span>`;
      if (state.recommended) labels.push(`<span>recommended: ${escapeHtml(state.recommended.title)}</span>`);
    } else {
      second = `<span>${state.option ? inlineHtml(state.option.title, noLinks(options)) : escapeHtml(state.words ?? '')}</span>`;
      if (state.asRecommended !== null) labels.push(`<span class="pill ${state.asRecommended ? 'ok' : 'warn'}">${state.asRecommended ? 'as recommended' : 'not as recommended'}</span>`);
      const who = whoWords(state.last);
      if (who) labels.push(`<span>${escapeHtml(who.charAt(0).toUpperCase() + who.slice(1))}</span>`);
      if (state.midway) labels.push('<span class="pill acc">asked for midway</span>');
      labels.push(state.sketch ? `<span>sketch ${escapeHtml(state.sketch.slug)}</span>` : '<span>no sketch</span>');
    }
    return `<a class="lrow" href="#dd-area-${attr(area.id)}"><span class="id">${at + 1}</span><div class="words dd-pair"><b>${inlineHtml(area.area, noLinks(options))}</b>${second}</div><span class="go">›</span><div class="labels">${labels.join('')}</div></a>`;
  });
  return `<h2 class="t-sect" id="dd-decisions">The decisions</h2>\n<div class="lrows dd-ledger">${rows.join('')}</div>`;
}

/** "The chosen direction" from the mark: the direction, its version, who marked, then the pins and the remarks. */
function markHtml(mark, options) {
  const plain = noLinks(options);
  const title = text(mark.title) ?? String(mark.direction ?? '');
  const labels = [
    `<span>${mark.version ? `version ${escapeHtml(mark.version)}` : 'written as text'}</span>`,
  ];
  if (typeof mark.as_recommended === 'boolean') labels.push(pill(mark.as_recommended ? 'ok' : 'warn', mark.as_recommended ? 'as recommended' : 'not as recommended'));
  const who = whoWords(mark.provenance ?? null);
  if (who) labels.push(`<span>chosen by ${escapeHtml(who)}</span>`);
  const rec = [`<div class="over">Chosen</div>\n<div><b>${inlineHtml(title, plain)}</b> <code>${escapeHtml(String(mark.direction ?? ''))}</code><div class="dd-labels t-meta">${labels.join('')}</div></div>`];
  if (mark.clickable) {
    rec.push(`<div class="over">Clickable page</div>\n<div>${pageLink(mark.clickable.page, 'Open the clickable page', options)} <span class="t-meta">${escapeHtml(mark.clickable.version)}</span></div>`);
  }
  const pins = (Array.isArray(mark.pins) ? mark.pins : []).filter(pin => pin && text(pin.words) !== null);
  if (pins.length) {
    const rows = pins.map(pin => `<li><code>${escapeHtml(String(pin.screen ?? ''))}</code> ${inlineHtml(pin.words, plain)}${text(pin.spot) ? ` <span class="t-meta">${escapeHtml(pin.spot.trim())}</span>` : ''}</li>`);
    rec.push(`<div class="over">Pins</div>\n<ul class="t-body">${rows.join('')}</ul>`);
  }
  const remarks = (Array.isArray(mark.remarks) ? mark.remarks : []).filter(remark => text(remark) !== null);
  if (remarks.length) rec.push(`<div class="over">Remarks</div>\n<ul class="t-body">${remarks.map(remark => `<li>${inlineHtml(remark, plain)}</li>`).join('')}</ul>`);
  return `<h2 class="t-sect" id="dd-direction">${escapeHtml(DIRECTION)}</h2>\n<div class="card flat dd-record"><div class="dd-rec">\n${rec.join('\n')}\n</div></div>`;
}

/** A sketch as a link, or its slug alone where nothing on disk opens it. */
const sketchLink = (sketch, options) => pageLink(sketch.href, sketch.slug, options);

/** `words` as a link to `href`, or alone where nothing on disk opens it. */
function pageLink(href, words, options) {
  const link = options.link && href ? options.link(href) : { kind: 'none' };
  const inner = `${escapeHtml(words)} <span class="fs-nt">↗</span>`;
  if (link.kind === 'none') return escapeHtml(words);
  if (link.kind === 'anchor') return `<a class="dd-sketch" href="${attr(link.href)}">${inner}</a>`;
  return `<span class="fam-link dd-sketch" data-kind="${attr(link.kind)}" data-href="${attr(link.href)}">${inner}</span>`;
}

function pictureHtml(sketch, title) {
  return sketch.picture ? `<div class="dd-pic"><img src="${attr(sketch.picture)}" alt="${attr(`The sketch ${sketch.slug}${title ? `: ${title}` : ''}`)}"></div>` : '';
}

function pill(kind, label) {
  return `<span class="pill${kind ? ` ${kind}` : ''}">${escapeHtml(label)}</span>`;
}

function roundWords(round) {
  return round > 1 ? `, in the ${ORDINALS[round] ?? `round ${round}`}${ORDINALS[round] ? ' round' : ''}` : '';
}

function recordHtml(area, state, number, design, run, options) {
  const plain = noLinks(options);
  const parts = [];
  parts.push(`<h3 class="t-row dd-h3" id="dd-area-${attr(area.id)}"><b><span class="doc-n">${number}</span> ${inlineHtml(area.area, plain)}</b></h3>`);
  const inside = [
    `<p class="t-read"><b>${inlineHtml(area.question, plain)}</b></p>`,
    `<p class="t-meta">${inlineHtml(area.why, plain)}</p>`,
  ];

  const rec = [];
  const sketchBlock = [];
  const sketchNote = [];
  if (state.midway && state.sketch) sketchNote.push(' · drawn midway, after you asked for it');
  if (state.sketch) {
    sketchBlock.push(`<div class="over">Sketch</div>\n<div>${sketchLink(state.sketch, options)} <span class="t-meta">${escapeHtml(state.sketch.version)}${state.sketch.href && state.sketch.href.includes('index.html#') ? ' · opens in the mockup viewer' : ''}${sketchNote.join('')}</span>${pictureHtml(state.sketch, state.option ? state.option.title : '')}</div>`);
  } else {
    sketchBlock.push('<div class="over">Sketch</div>\n<div><span class="t-meta">No sketch.</span></div>');
  }

  let notTaken = area.alternatives;
  if (!state.decided) {
    rec.push(`<div class="over">Chosen</div>\n<div><b>${state.leftOpen ? 'Left open' : 'Not chosen yet'}</b></div>`);
    if (state.recommended) {
      rec.push(`<div class="over">Recommended</div>\n<div><b>${inlineHtml(state.recommended.title, plain)}</b> <code>${escapeHtml(state.recommended.id)}</code>${state.recommended && area.recommendation ? `<div class="t-body">${inlineHtml(area.recommendation.reason, plain)}</div>` : ''}</div>`);
    }
    if (state.rounds.length) rec.push(`<div class="over">Answers</div>${roundsHtml(state, area)}`);
  } else {
    const who = whoWords(state.last);
    const labels = [];
    if (state.asRecommended !== null) labels.push(pill(state.asRecommended ? 'ok' : 'warn', state.asRecommended ? 'as recommended' : 'not as recommended'));
    if (state.midway) labels.push(pill('acc', 'asked for midway'));
    if (who) labels.push(`<span>chosen by ${escapeHtml(who)}${roundWords(state.last ? state.last.round : 1)}</span>`);
    const title = state.option ? `<b>${inlineHtml(state.option.title, plain)}</b> <code>${escapeHtml(state.option.id)}</code>` : `<b>${escapeHtml(state.words ?? '')}</b>`;
    rec.push(`<div class="over">Chosen</div>\n<div>${title}${labels.length ? `<div class="dd-labels t-meta">${labels.join('')}</div>` : ''}</div>`);
    if (state.rounds.length > 1) rec.push(`<div class="over">Answers</div>${roundsHtml(state, area)}`);
    if (state.reason) rec.push(`<div class="over">Why</div>\n<div class="t-body">${inlineHtml(state.reason, plain)}</div>`);
    if (state.option) {
      rec.push(`<div class="over">Accepted with it</div>\n<ul class="t-body">${state.option.cons.map(con => `<li>${inlineHtml(con, plain)}</li>`).join('')}</ul>`);
      notTaken = area.alternatives.filter(each => each !== state.option);
    }
  }
  rec.push(...sketchBlock);
  inside.push(`<div class="dd-rec">\n${rec.join('\n')}\n</div>`);

  // The options not taken: one closed row, with every option open for an area not decided yet.
  const alts = notTaken.map(alternative => {
    const found = design.exists ? sketchFor(area, alternative, design) : null;
    const link = found ? `<div class="dd-labels t-meta">${sketchLink(found, options)}<span>sketch in ${escapeHtml(found.version)}</span></div>` : '';
    return `<div class="dd-alt"><div><b>${inlineHtml(alternative.title, plain)}</b> <code>${escapeHtml(alternative.id)}</code></div><div class="t-body">${pill('ok', 'Pro')} ${inlineHtml(alternative.key_pro, plain)}</div><div class="t-body">${pill('crit', 'Con')} ${inlineHtml(alternative.key_con, plain)}</div>${link}</div>`;
  });
  if (!state.decided) {
    inside.push(`<div class="dd-folds dd-gap"><div class="over">Every option</div>\n${alts.join('\n')}</div>`);
  } else if (alts.length) {
    const titles = notTaken.map(alternative => escapeHtml(alternative.title)).join(' · ');
    inside.push(`<details class="dd-folds dd-gap"><summary class="fold"><span class="caret">▸</span><span class="doc-w"><b>Options not taken</b> <span class="t-meta">${notTaken.length} · ${titles}</span></span></summary>\n<div class="foldbody">\n${alts.join('\n')}\n</div>\n</details>`);
  }
  parts.push(`<div class="card flat dd-record${state.rounds.length > 1 ? ' dd-tworounds' : ''}${state.midway ? ' dd-midway' : ''}">\n${inside.join('\n')}\n</div>`);
  void run;
  return parts.join('\n');
}

/** An option's own sketch, found as the chosen one is. */
function sketchFor(area, alternative, design) {
  const slug = `${area.id}-${alternative.id}`;
  const held = versionHolding(slug, design);
  return held === null ? null : drawn(slug, held.version, design, held.folder);
}

/** Each round's answer in order, the last marked in effect. */
function roundsHtml(state, area) {
  const last = state.rounds.length - 1;
  const lines = state.rounds.map((item, at) => {
    const ids = listOf(item.chosen);
    const check = ids.includes(INVESTIGATE_FIRST_ID);
    const option = area.alternatives.find(each => ids.includes(each.id)) ?? null;
    const words = check ? 'A check asked for' : option ? option.title : text(item.answer) ?? text(item.decision) ?? '';
    const marked = at === last && state.decided ? pill('ok', 'in effect') : at < last ? pill('', `replaced by round ${state.rounds[at + 1].round}`) : '';
    const who = whoWords(item);
    const body = check ? '' : `<div class="t-body">Chosen${who ? ` by ${escapeHtml(who)}` : ''}${item.as_recommended === true ? ', as recommended' : item.as_recommended === false ? ', not as recommended' : ''}.</div>`;
    return `<div class="dd-round${at === last && state.decided ? ' dd-ineffect' : ''}"><div><b>Round ${item.round}</b> · ${escapeHtml(words)} ${marked}</div>${body}</div>`;
  });
  return `<div class="dd-rounds">${lines.join('')}</div>`;
}

/** The accepted trade-offs: the phase's own list, else its risks tagged `tradeoff`. */
function acceptedOf(design) {
  const listed = design.tradeOffs.map(item => (typeof item === 'string' ? item.trim() : '')).filter(item => item !== '' && !saysNone(item));
  return listed.length ? listed : design.risks.filter(risk => risk.tag === 'tradeoff').map(risk => risk.risk);
}

function risksHtml(design, options) {
  const plain = noLinks(options);
  const accepted = acceptedOf(design);
  const groups = [];
  if (accepted.length) groups.push(['accepted trade-off', '', accepted.map(item => item)]);
  for (const [tag, label, kind] of TAGS) {
    const held = design.risks.filter(risk => risk.tag === tag);
    if (held.length) groups.push([label, kind, held.map(risk => (risk.change ? `${risk.risk} → ${risk.change}` : risk.risk))]);
  }
  if (!groups.length) return null;
  const count = groups.reduce((sum, group) => sum + group[2].length, 0);
  const body = groups.map(([label, kind, items]) => `<div class="over dd-tag">${escapeHtml(label)} <span class="doc-n">${items.length}</span></div><div class="lrows">${items.map(item => `<div class="lrow"><span class="id"><span class="pill${kind ? ` ${kind}` : ''}">${escapeHtml(label)}</span></span><div class="words">${inlineHtml(plainText(item) === item ? item : item, plain)}</div></div>`).join('')}</div>`);
  return { count, html: `<h2 class="t-sect" id="dd-risks">Trade-offs and risks</h2>\n${body.join('')}` };
}
