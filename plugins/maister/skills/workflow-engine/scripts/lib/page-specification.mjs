/**
 * The specification's template: the page of `spec.md` and `feature-spec.md`.
 *
 * It sits over the common page (`page.mjs`), which keeps the title, the line,
 * the summary card and the foot; the template gains a clause on the line,
 * replaces the tiles and puts its views where the sections would be, in this
 * order: the goal; the tiles; the scope band; the requirements (or, for a
 * feature specification, its screens and steps); the stories; the technical
 * sections as closed rows; the success criteria. Every section it has no view
 * for follows as written, in the document's order.
 *
 * A view that cannot be filled because the document departs from its fixed
 * shape (`page-shape.mjs`) is the section as written under one line, "Shown as
 * written: this view needs <what>.", with the words the shape check prints.
 *
 * `run` carries, besides the common page's facts, what the record gives the
 * template: `audit` ({completed, requirements}: whether the audit's phase has
 * completed, and the ids its fixes name) and `openRisks` (the writing phase's
 * recorded risks tagged open or stop). With no run, the open risks are the
 * items under `Open Questions / Risks`.
 */

import { escapeHtml } from '../../../mockup-studio/scripts/lib/render.mjs';
import { blocksHtml, inlineHtml } from './markdown.mjs';
import { plainText, sameHeading } from './page.mjs';
import { readSpecification, storyTitle } from './page-shape.mjs';

const AUDITED = 'changed by the audit';

/** The template for one kind of specification, `spec` or `feature-spec`. */
export function specificationTemplate(kind) {
  return {
    clause(run) {
      const audited = !!(run && run.audit && run.audit.completed);
      return `marks and counts from the run's record${audited ? ' after its audit' : ''}`;
    },
    compose: context => compose(kind, context),
  };
}

const named = (section, name) => sameHeading(section.heading.text, name);

/** The line a view as written sits under. */
function shownAsWritten(what) {
  return `<p class="t-meta">Shown as written: this view needs ${escapeHtml(what)}.</p>`;
}

function asWritten(section, options, line = null) {
  const heading = blocksHtml([section.heading], options);
  return `${heading}\n${line === null ? '' : `${shownAsWritten(line)}\n`}${blocksHtml(section.blocks, options)}`;
}

/** The text of a list item: its first paragraph bare, then whatever else it holds. */
function itemHtml(item, options) {
  const [first, ...rest] = item.blocks;
  if (first && first.type === 'paragraph') return [inlineHtml(first.text, options), rest.length ? blocksHtml(rest, options) : ''].filter(Boolean).join('\n');
  return blocksHtml(item.blocks, options);
}

const attr = value => escapeHtml(String(value));

function compose(kind, { blocks, summary, others, options, run, rowOf, summaryRow }) {
  const feature = kind === 'feature-spec';
  const spec = readSpecification(kind, blocks);
  const consumed = new Set(summary);
  const byId = new Map(others.map(section => [section.heading.id, section]));
  // The check reads its own copy of the sections: the page's section is the one with the same anchor.
  const take = section => {
    const own = byId.get(section.heading.id);
    if (own) consumed.add(own);
  };
  const head = [];
  const views = [];
  const rows = [];
  const find = name => others.find(section => named(section, name));
  const noLinks = { ...options, links: false };

  // Which stories exist and may be linked to: a story needs a heading in the fixed form.
  const stories = spec.storiesHeading && !spec.storiesFault ? spec.stories : [];
  const storyHref = story => `#${story.heading.id}`;
  const rowId = id => `sp-req-${id}`;
  const listed = run && Array.isArray(run.confirmed) ? run.confirmed : [];
  // A heading keeps the mark it was written with; the checkpoint's answer confirms the stories it listed.
  const approved = story => !marked(story) && listed.some(line => opensWithStory(line, story.id));
  const confirmed = story => marked(story) || approved(story);
  const audit = run && run.audit && run.audit.completed ? new Set(run.audit.requirements ?? []) : null;

  // Goal.
  const goalSection = spec.goal ? spec.goal.section : null;
  if (goalSection) {
    take(goalSection);
    if (spec.goal.fault) head.push(asWritten(goalSection, options, spec.goal.fault));
    else {
      head.push(`<section class="sp-goal">\n<h2 class="over" id="${attr(goalSection.heading.id)}">${inlineHtml(goalSection.heading.text, options)}</h2>\n${blocksHtml(goalSection.blocks, options)}\n</section>`);
    }
    rows.push({ heading: goalSection.heading, subs: [] });
  }
  if (summaryRow) rows.push(summaryRow);

  // The scope band.
  const covers = stories.length > 0;
  const scopeOut = spec.outOfScope && !spec.outOfScope.fault ? spec.outOfScope : null;
  if (spec.outOfScope) take(spec.outOfScope.section);
  const band = [];
  if (covers) {
    const items = stories.map(story => {
      const done = confirmed(story);
      return `<a class="lrow" href="${attr(storyHref(story))}"><span class="id"><span class="dot ${done ? 'ok' : 'warn'}"></span></span><span class="words"><b class="sp-link">${escapeHtml(storyTitle(story.id))}</b> <span class="pill ${done ? 'ok' : 'warn'}">${done ? 'confirmed' : 'drafted'}</span><span class="t-body sp-act">${inlineHtml(story.action.text, noLinks)}</span></span><span class="go">›</span></a>`;
    });
    band.push(`<div>\n<div class="over">What this covers <span class="doc-n">${stories.length}</span></div>\n<div class="lrows sp-covers">${items.join('')}</div>\n</div>`);
  }
  if (scopeOut) {
    const items = scopeOut.items.map((item, at) => `<div class="lrow"><span class="id">${at + 1}</span><span class="words">${itemHtml(item, options)}</span></div>`);
    band.push(`<div>\n<div class="over">Left out <span class="doc-n">${scopeOut.items.length}</span></div>\n<div class="lrows sp-out">${items.join('')}</div>\n</div>`);
  }
  if (band.length) {
    views.push(`<h2 class="t-sect" id="sp-scope">Scope</h2>\n<div class="grid2 sp-pair sp-scope${band.length === 1 ? ' sp-one' : ''}">\n${band.join('\n')}\n</div>`);
    rows.push({ heading: { id: 'sp-scope', text: 'Scope' }, subs: [], count: covers ? stories.length : scopeOut.items.length });
  }

  // The requirements, or the screens and steps.
  const served = new Map();
  const settles = new Map();
  let requirementsCount = null;
  let reqHeadingId = null;
  if (!feature) {
    const req = spec.requirements;
    if (req) {
      take(req.section);
      reqHeadingId = req.section.heading.id;
      if (req.fault) {
        views.push(asWritten(req.section, options, req.fault));
        rows.push({ heading: req.section.heading, subs: [] });
      } else {
        const sectionOf = new Map(req.sections.map(each => [each.id, each]));
        const idOfHeading = new Map(spec.headings.map(heading => [plainText(heading.text).trim().toLowerCase(), heading.id]));
        for (const row of req.rows) {
          for (const name of row.settled) {
            const key = name.toLowerCase();
            if (!settles.has(key)) settles.set(key, []);
            settles.get(key).push(row.id);
          }
          for (const story of stories) {
            if (row.serves === 'all' || (Array.isArray(row.serves) && row.serves.includes(story.id))) {
              if (!served.has(story.id)) served.set(story.id, []);
              served.get(story.id).push(row.id);
            }
          }
        }
        const lines = req.rows.map(row => {
          const open = sectionOf.get(row.id);
          const labels = [];
          if (audit && audit.has(row.id)) labels.push(`<span class="pill info">${AUDITED}</span>`);
          if (row.serves === 'all') labels.push('serves <span class="pill">every story</span>');
          else if (Array.isArray(row.serves) && stories.length) {
            const links = row.serves.map(id => stories.find(story => story.id === id)).filter(Boolean).map(story => `<a href="${attr(storyHref(story))}">${escapeHtml(storyTitle(story.id))}</a>`);
            if (links.length) labels.push(`serves ${links.join(' ')}`);
          }
          if (row.settled.length) {
            const links = row.settled.map(name => {
              const id = idOfHeading.get(name.toLowerCase());
              return id ? `<a href="#${attr(id)}">${escapeHtml(name)} ›</a>` : escapeHtml(name);
            });
            labels.push(`<span class="fs-settle">settled in ${links.join(' ')}</span>`);
          }
          const under = open
            ? `<details class="fs-under" id="${attr(open.heading.id)}"><summary class="over"><span class="caret">▸</span> Requirement <code>${escapeHtml(row.id)}</code>, in full</summary>\n${blocksHtml(open.blocks, options)}\n</details>`
            : '';
          return `<div class="lrow${open ? ' sp-reqopen' : ''}" id="${attr(rowId(row.id))}"><span class="id">${escapeHtml(row.id)}</span><span class="words">${inlineHtml(row.text, options)}</span><span class="go"></span><div class="labels">${labels.join(' ')}</div>${under}</div>`;
        });
        requirementsCount = req.rows.length;
        const rest = [...req.rest, ...req.sections.filter(each => !req.rows.some(row => row.id === each.id)).flatMap(each => [each.heading, ...each.blocks])];
        views.push(`<h2 class="t-sect" id="${attr(reqHeadingId)}">Requirements <span class="doc-n">${req.rows.length}</span></h2>\n<div class="lrows sp-reqrows">${lines.join('')}</div>${rest.length ? `\n${blocksHtml(rest, options)}` : ''}`);
        rows.push({ heading: { id: reqHeadingId, text: 'Requirements' }, subs: [], count: req.rows.length });
      }
    }
  } else if (spec.screens && !spec.screens.fault) {
    const items = spec.screens.items.map(item => {
      const links = Array.isArray(item.serves) ? item.serves.map(id => stories.find(story => story.id === id)).filter(Boolean).map(story => `<a href="${attr(storyHref(story))}">${escapeHtml(storyTitle(story.id))}</a>`) : [];
      const labels = item.serves === 'all' ? 'serves <span class="pill">every story</span>' : links.length ? `serves ${links.join(' ')}` : '';
      return `<div class="lrow"><span class="id">${escapeHtml(item.number)}</span><span class="words"><a href="#${attr(item.section.heading.id)}">${escapeHtml(item.title)}</a></span><span class="go">›</span><div class="labels">${labels}</div></div>`;
    });
    requirementsCount = items.length;
    views.push(`<h2 class="t-sect" id="sp-screens">Screens and steps <span class="doc-n">${items.length}</span></h2>\n<div class="lrows sp-reqrows">${items.join('')}</div>`);
    rows.push({ heading: { id: 'sp-screens', text: 'Screens and steps' }, subs: [], count: items.length });
  } else if (spec.screens) {
    // The numbered sections follow as written; the line says what the view needed.
    views.push(shownAsWritten(spec.screens.fault));
  }

  // The stories.
  if (spec.storiesHeading) {
    const section = spec.storiesHeading;
    take(section);
    if (spec.storiesFault) {
      views.push(asWritten(section, options, spec.storiesFault));
      rows.push({ heading: section.heading, subs: [] });
    } else {
      const cards = stories.map(story => {
        const done = confirmed(story);
        const extra = approved(story) ? 'by approving the specification' : story.mark.replace(/^(confirmed|drafted)\s*[,;:]?\s*/i, '');
        const by = served.get(story.id) ?? [];
        const line = by.length ? by.map(id => `<a href="#${attr(rowId(id))}">${escapeHtml(id)}</a>`).join(' ') : 'none';
        return `<article class="card flat sp-card"><div class="sp-shead"><h3 class="t-row" id="${attr(story.heading.id)}">${escapeHtml(storyTitle(story.id))}</h3><span class="pill ${done ? 'ok' : 'warn'}">${done ? 'confirmed' : 'drafted'}</span>${extra ? `<span class="t-meta">${escapeHtml(extra)}</span>` : ''}</div>\n${blocksHtml(story.blocks, options)}\n${!feature && spec.requirements && !spec.requirements.fault ? `<div class="t-meta sp-served"><span>Served by requirements</span> ${line}</div>` : ''}</article>`;
      });
      views.push(`<h2 class="t-sect" id="${attr(section.heading.id)}">Stories <span class="doc-n">${stories.length}</span></h2>\n${spec.storiesLead.length ? `${blocksHtml(spec.storiesLead, options)}\n` : ''}<div class="sp-stories">${cards.join('\n')}</div>`);
      rows.push({ heading: { id: section.heading.id, text: 'Stories' }, subs: [], count: stories.length });
    }
  }

  // The technical sections: each third-level heading is a closed row that settles requirements.
  const tech = find('Technical Approach');
  if (tech) {
    consumed.add(tech);
    const parts = [];
    const intro = [];
    for (const block of tech.blocks) {
      if (block.type === 'heading' && block.level === 3) parts.push({ heading: block, blocks: [] });
      else if (parts.length) parts[parts.length - 1].blocks.push(block);
      else intro.push(block);
    }
    const folds = parts.map(part => {
      const ids = settles.get(plainText(part.heading.text).trim().toLowerCase()) ?? [];
      const end = ids.length ? `<span class="end">settles ${ids.map(id => `<a href="#${attr(rowId(id))}">${escapeHtml(id)}</a>`).join(' ')}</span>` : '';
      return `<details class="sp-fold" id="${attr(part.heading.id)}"><summary class="fold"><span class="caret">▸</span><span class="doc-w">${inlineHtml(part.heading.text, noLinks)}</span>${end}</summary>\n<div class="foldbody">\n${blocksHtml(part.blocks, options)}\n</div>\n</details>`;
    });
    views.push(`<h2 class="t-sect" id="${attr(tech.heading.id)}">${inlineHtml(tech.heading.text, options)}${parts.length ? ` <span class="doc-n">${parts.length}</span>` : ''}</h2>\n${intro.length ? `${blocksHtml(intro, options)}\n` : ''}<div class="sp-folds">${folds.join('')}</div>`);
    rows.push({ heading: tech.heading, subs: [], count: parts.length });
  }

  // The success criteria, as written.
  const success = find('Success Criteria');
  if (success) {
    consumed.add(success);
    views.push(blocksHtml([success.heading, ...success.blocks], options));
    const items = success.blocks.filter(block => block.type === 'list').reduce((sum, list) => sum + list.items.length, 0);
    rows.push({ heading: success.heading, subs: [], count: items });
  }

  // An out-of-scope section that is not a list stays as written, under the line.
  if (spec.outOfScope && spec.outOfScope.fault) {
    views.push(asWritten(spec.outOfScope.section, options, spec.outOfScope.fault));
    rows.push(rowOf(spec.outOfScope.section));
  }

  return { head, tiles: tilesOf(), views, consumed, rows };

  function tilesOf() {
    const tiles = [];
    if (requirementsCount) {
      tiles.push([requirementsCount, feature ? 'screens and steps' : 'requirements', feature ? 'sp-screens' : reqHeadingId]);
    }
    if (stories.length) {
      const unconfirmed = stories.filter(story => !confirmed(story)).length;
      tiles.push([stories.length, `stories · ${unconfirmed ? `${unconfirmed} not` : 'all'} confirmed`, spec.storiesHeading.heading.id]);
    }
    if (scopeOut && scopeOut.items.length) tiles.push([scopeOut.items.length, 'left out', 'sp-scope']);
    const risks = run && typeof run.openRisks === 'number' ? run.openRisks : itemsUnder(summary, 'Open Questions / Risks');
    if (risks > 0) {
      const section = summary.find(each => sameHeading(each.heading.text, 'Open Questions / Risks'));
      tiles.push([risks, 'open risks', section ? section.heading.id : null]);
    }
    if (!tiles.length) return null;
    const cell = ([count, label, id]) => (id ? `<a href="#${attr(id)}"><b>${count}</b>${escapeHtml(label)}</a>` : `<span><b>${count}</b>${escapeHtml(label)}</span>`);
    return `<div class="doc-tiles">${tiles.map(cell).join('')}</div>`;
  }
}

/** Whether a story's heading in the document says it was confirmed. */
function marked(story) {
  return /^confirmed/i.test(story.mark);
}

/** Whether `line`, one of the stories a step listed, opens with the story `id`: its key, its bare id or its name. */
function opensWithStory(line, id) {
  const slug = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').replace(/^user-story-/, '');
  const opening = /^(.+?)(?:\s*\((?:confirmed|drafted)[^)]*\))?[`*]*\s*(?::|\s[—–-]\s)/.exec(`${line.trim()}:`)[1];
  return [id, storyTitle(id)].some(name => slug(name) === slug(opening));
}

function itemsUnder(summary, heading) {
  const section = summary.find(each => sameHeading(each.heading.text, heading));
  if (!section) return 0;
  return section.blocks.filter(block => block.type === 'list').reduce((sum, list) => sum + list.items.length, 0);
}
