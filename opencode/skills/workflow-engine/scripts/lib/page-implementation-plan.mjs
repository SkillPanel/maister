/**
 * The implementation plan's template: the page of `implementation-plan.md`.
 *
 * It sits over the common page (`page.mjs`), which keeps the title, the line,
 * the summary card and the foot; the template replaces the tiles and puts its
 * views where the sections would be, in this order: the tiles (groups, steps,
 * waves, files touched); the lead band by moment; the waves view; the task
 * groups in the plan's order. Every section it has no view for follows as
 * written, in the document's order.
 *
 * It draws from the plan, the work log beside it and the run's "in sequence"
 * setting. Group states, stamps and waves are those `deriveProgress` gives:
 * waves already run come from the work log, waves still to run from
 * `plannedWaves`, so the page and the dashboard's data agree.
 *
 * The moment: no wave started (every group open, the band "The plan"); a wave
 * started and a group not ended (the band "Now", only a group that is running,
 * was sent back or holds a skipped step open); every group done or skipped
 * (the band "Done", the same groups open). From the first wave on the band
 * ends with "Progress as recorded when wave <k> started.", which the family
 * script hides while it can read the run's data again; inside a run the body
 * carries `data-fam-progress` for that reread. Printed, every group is open.
 *
 * `implementationPlanTemplate({log})`: `log()` the work log's text or null,
 * read by the caller so the template stays pure. The plan's text and the run's
 * "in sequence" setting (`run.sequential`) come with the context the common
 * page hands every template.
 */

import path from 'node:path';
import { escapeHtml } from '../../../mockup-studio/scripts/lib/render.mjs';
import { blocksHtml, inlineHtml } from './markdown.mjs';
import { labelFor, plainText, timeElement } from './page.mjs';
import { PLAN_WORDS, readPlanGroups } from './page-shape.mjs';
import { REVERT_HEADING, deriveProgress, stampOf } from './dashboard.mjs';
import { groupAlternation, groupKey } from './group-id.mjs';

const attr = value => escapeHtml(String(value));

/** Each state's word, its mark and its class on a wave entry and a card. */
const STATES = {
  done: { word: 'done', dot: 'ok', cls: 'ok' },
  skipped: { word: 'skipped', dot: 'skip', cls: 'ok' },
  running: { word: 'running', dot: 'run', cls: 'run' },
  reverted: { word: 'sent back', dot: 'warn', cls: 'back' },
  to_run: { word: 'to run', dot: 'todo', cls: 'todo' },
};

const KEY = ['done', 'running', 'to_run', 'skipped', 'reverted'];

/** How many files a card lists before the rest open in place. */
const FILES_SHOWN = 5;

/** The template for the implementation plan. */
export function implementationPlanTemplate({ log = () => null } = {}) {
  return {
    clause: () => '',
    compose: context => compose(context, log),
  };
}

/** "a", "a and b", "a, b and c". */
function joined(items) {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** A stamp after its `lead` as a time element when it is a zoned ISO time (`timeElement`), else both as written. */
function timeHtml(stamp, lead) {
  if (typeof stamp !== 'string' || stamp === '') return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/.test(stamp)) {
    return timeElement(stamp, lead);
  }
  return escapeHtml(`${lead}${stamp}`);
}

/** The time between two stamps as "2 h 30 min", or null when either is not a time. */
function elapsed(from, to) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  const minutes = Math.floor((end - start) / 60000);
  const hours = Math.floor(minutes / 60);
  if (!hours) return `${minutes} min`;
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

/** Wave numbers as words: "wave 4", "waves 4 and 5", "waves 1 to 3". */
function wavesWords(numbers) {
  if (numbers.length === 1) return `wave ${numbers[0]}`;
  const contiguous = numbers.every((n, at) => at === 0 || n === numbers[at - 1] + 1);
  if (contiguous && numbers.length > 2) return `waves ${numbers[0]} to ${numbers[numbers.length - 1]}`;
  return `waves ${joined(numbers.map(String))}`;
}

const capital = text => text.charAt(0).toUpperCase() + text.slice(1);

function compose({ blocks, markdown = '', summary, others, preamble = [], options, run, summaryRow }, log) {
  const sequential = !!(run && run.sequential);
  const plan = readPlanGroups(blocks);
  const consumed = new Set(summary);
  const rows = summaryRow ? [summaryRow] : [];
  if (!plan.groups.length) return { head: [], tiles: null, views: [], consumed, rows };

  const logText = (() => {
    try {
      return log() ?? '';
    } catch {
      return '';
    }
  })();
  const progress = deriveProgress(markdown, logText, { sequential });
  const noLinks = { ...options, links: false };
  const ids = plan.groups.map(group => group.id);
  const keyOf = id => groupKey(String(id));
  const byKey = new Map(plan.groups.map(group => [keyOf(group.id), group]));
  const status = new Map((progress ? progress.groups : []).map(entry => [keyOf(entry.group), entry]));
  const stateOf = group => status.get(keyOf(group.id))?.state ?? 'to_run';
  const atOf = group => status.get(keyOf(group.id))?.at ?? null;
  const waves = progress ? progress.waves : [];
  const depsOk = plan.groups.every(group => group.facts.deps !== null);
  const runWaves = waves.filter(wave => wave.started !== null);
  const lastStarted = runWaves.length ? runWaves[runWaves.length - 1] : null;

  // The work log's Reverted headings: the wave each sent a group back from, its stamp and its reason.
  const reverts = [];
  for (const entry of logText.matchAll(REVERT_HEADING(groupAlternation(ids)))) {
    const wave = /\(wave\s*(\d+)/i.exec(entry[0]);
    reverts.push({ key: keyOf(entry[1]), wave: wave ? Number(wave[1]) : null, at: stampOf(entry[0]), reason: entry[2].trim() });
  }

  const steps = plan.groups.reduce((sum, group) => sum + group.steps.length, 0);
  const stepsDone = plan.groups.reduce((sum, group) => sum + group.steps.filter(step => step.task !== 'open').length, 0);
  const stepsSkipped = plan.groups.reduce((sum, group) => sum + group.steps.filter(step => step.task === 'struck').length, 0);
  const files = new Set(plan.groups.flatMap(group => group.facts.files ?? []));
  const states = plan.groups.map(stateOf);
  const ended = states.every(state => state === 'done' || state === 'skipped');
  const moment = ended ? 'done' : lastStarted || states.some(state => state !== 'to_run') ? 'now' : 'plan';

  // The section the groups are under keeps its anchor; its other blocks follow the groups as written.
  // Groups written before any second-level heading sit in the preamble, which the template then draws too.
  const fromPreamble = plan.groups.some(group => preamble.includes(group.heading));
  const holding = [
    ...(fromPreamble ? [{ heading: null, blocks: preamble }] : []),
    ...others.filter(section => plan.groups.some(group => section.blocks.includes(group.heading))),
  ];
  for (const section of holding) if (section.heading) consumed.add(section);
  const owned = new Set(plan.groups.flatMap(group => [group.heading, ...group.blocks]));
  const before = [];
  const after = [];
  for (const section of holding) {
    const firstAt = section.blocks.findIndex(block => owned.has(block));
    section.blocks.forEach((block, at) => {
      if (!owned.has(block)) (at < firstAt ? before : after).push(block);
    });
  }
  const named = holding.find(section => section.heading);
  const groupsId = named ? named.heading.id : 'pl-groups';
  const wavesShown = depsOk && waves.length > 0;

  const open = group => moment === 'plan' || ['running', 'reverted'].includes(stateOf(group)) || group.steps.some(step => step.task === 'struck');
  const head = [];
  const views = [band()];
  if (wavesShown) {
    views.push(wavesView());
    rows.push({ heading: { id: 'pl-waves', text: 'Waves' }, subs: [], count: waves.length });
  }
  views.push(groupsView());

  rows.push({
    heading: { id: groupsId, text: 'Task groups' },
    subs: plan.groups.filter(open).map(group => ({ id: group.heading.id, text: moment === 'plan' ? `${group.id} ${group.title}` : `${group.id} · ${subWord(group)}` })),
    count: plan.groups.length,
  });

  const facts = run ? [['data-fam-progress', `${progress ? progress.groups_done : 0}:${lastStarted ? lastStarted.wave : 0}`]] : [];
  return { head, tiles: tiles(), views, consumed, rows, facts, preamble: !fromPreamble };

  function subWord(group) {
    const skipped = group.steps.filter(step => step.task === 'struck').length;
    const state = stateOf(group);
    if (state === 'running' || state === 'reverted') return STATES[state].word;
    return skipped === 1 ? 'one step skipped' : `${skipped} steps skipped`;
  }

  function tiles() {
    const cells = [
      [plan.groups.length, labelFor(plan.groups.length, 'group', 'groups'), groupsId],
      [steps, labelFor(steps, 'step', 'steps'), null],
      [wavesShown ? waves.length : 0, labelFor(waves.length, 'wave', 'waves'), 'pl-waves'],
      [files.size, labelFor(files.size, 'file touched', 'files touched'), null],
    ].filter(([count]) => count > 0);
    if (!cells.length) return null;
    const cell = ([count, label, id]) => (id ? `<a href="#${attr(id)}"><b>${count}</b>${label}</a>` : `<span><b>${count}</b>${label}</span>`);
    return `<div class="doc-tiles">${cells.map(cell).join('')}</div>`;
  }

  function band() {
    const asOf = lastStarted ? `\n<div class="t-meta pl-asof">Progress as recorded when wave ${lastStarted.wave} started.</div>` : '';
    if (moment === 'plan') {
      const side = waves.filter(wave => wave.groups.length > 1).length;
      const first = wavesShown
        ? `${counted(plan.groups.length, 'group', 'groups')} in ${counted(waves.length, 'wave', 'waves')} · ${counted(steps, 'step', 'steps')}`
        : `${counted(plan.groups.length, 'group', 'groups')} · ${counted(steps, 'step', 'steps')}`;
      const second = [wavesShown && side ? `${side} ${side === 1 ? 'wave runs' : 'waves run'} groups side by side` : null, 'no group started'].filter(Boolean).join(' · ');
      return `<div class="band pl-lead">\n<div class="over">The plan</div>\n<div class="t-sect">${first}</div>\n<div class="t-meta">${second}</div>\n</div>`;
    }
    if (moment === 'now') {
      const running = plan.groups.filter(group => stateOf(group) === 'running').map(group => group.id);
      const back = plan.groups.filter(group => stateOf(group) === 'reverted').map(group => group.id);
      const first = [
        lastStarted ? `Wave ${lastStarted.wave} of ${waves.length}` : null,
        running.length === 1 ? `group ${running[0]} running` : running.length ? `groups ${joined(running)} running side by side` : null,
        back.length === 1 ? `group ${back[0]} sent back` : back.length ? `groups ${joined(back)} sent back` : null,
      ].filter(Boolean);
      const done = progress ? progress.groups_done : 0;
      const second = [
        `${done} of ${counted(plan.groups.length, 'group', 'groups')} done`,
        `${stepsDone} of ${counted(steps, 'step', 'steps')}`,
      ];
      const width = n => `${Math.round((n / plan.groups.length) * 1000) / 10}%`;
      const meter = `<div class="meter"><i class="ok" style="width:${width(done)}"></i><i class="run" style="width:${width(running.length)}"></i></div>`;
      return `<div class="band pl-lead">\n<div class="over">Now</div>\n<div class="t-sect">${escapeHtml(capital(first.join(' · ')) || 'Work going')}</div>\n${meter}\n<div class="t-meta">${second.join(' · ')}${lastStarted ? timeHtml(lastStarted.started, ' · since ') : ''}</div>${asOf}\n</div>`;
    }
    const sentBack = new Set(reverts.map(entry => entry.key)).size;
    const stamps = plan.groups.map(atOf).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b));
    const took = runWaves.length && stamps.length ? elapsed(runWaves[0].started, stamps[stamps.length - 1]) : null;
    const second = [
      stepsSkipped ? `${counted(stepsSkipped, 'step', 'steps')} skipped` : null,
      sentBack ? `${counted(sentBack, 'group', 'groups')} sent back` : null,
      took ? `took ${took}` : null,
    ].filter(Boolean);
    const first = wavesShown ? `${counted(plan.groups.length, 'group', 'groups')} in ${counted(waves.length, 'wave', 'waves')}` : counted(plan.groups.length, 'group', 'groups');
    return `<div class="band ok pl-lead">\n<div class="over">Done</div>\n<div class="t-sect">${first}</div>${second.length ? `\n<div class="t-meta">${second.join(' · ')}</div>` : ''}${asOf}\n</div>`;
  }

  function wavesView() {
    const ran = runWaves.map(wave => wave.wave);
    const worked = waves.filter(wave => wave.started === null).map(wave => wave.wave);
    const worksOut = "worked out from each group's dependencies and files";
    let line;
    if (!ran.length) line = `Every wave is ${worksOut}; the groups of one row run side by side.`;
    else if (!worked.length) line = 'Every wave is as the work log records it.';
    else line = `${capital(wavesWords(ran))} ${ran.length === 1 ? 'is' : 'are'} as the work log records ${ran.length === 1 ? 'it' : 'them'}; ${wavesWords(worked)} ${worked.length === 1 ? 'is' : 'are'} ${worksOut}.`;
    if (worked.length && sequential) line += ' The run goes in sequence, so each wave is one group.';
    else if (worked.length && plan.groups.some(group => group.facts.files === null && group.facts.written['Files to Modify'] === null)) line += ' A group has no "Files to Modify" line, so each wave is one group.';

    const rowsHtml = waves.map(wave => {
      const planned = wave.started === null;
      const entries = wave.groups.map(id => byKey.get(keyOf(id))).filter(Boolean).map(group => {
        let state = stateOf(group);
        if (planned && state === 'reverted') state = 'to_run';
        if (!planned && reverts.some(entry => entry.key === keyOf(group.id) && entry.wave === wave.wave)) state = 'reverted';
        return { group, state };
      });
      const rowState = planned ? 'todo'
        : entries.some(entry => entry.state === 'running') ? 'run'
          : entries.every(entry => entry.state === 'done' || entry.state === 'skipped') ? 'ok'
            : entries.some(entry => entry.state === 'reverted') ? 'warn' : 'todo';
      const side = entries.length > 1 ? `<span class="pill">${entries.length} side by side</span>` : '';
      const cards = entries.map(({ group, state }) => {
        const deps = group.facts.deps ?? [];
        const meta = [counted(group.steps.length, 'step', 'steps'), deps.length ? `after ${deps.join(', ')}` : null, STATES[state].word].filter(Boolean).join(' · ');
        return `<a class="wv-g ${STATES[state].cls}" href="#${attr(group.heading.id)}"><span class="wv-t"><span class="id">${escapeHtml(group.id)}</span> ${inlineHtml(group.title, noLinks)}</span><span class="wv-m">${escapeHtml(meta)}</span></a>`;
      });
      return `<div class="wv-row ${rowState}"><div class="wv-lab"><span class="dot ${rowState}"></span><span>Wave ${wave.wave}</span>${side}</div><div class="wv-lane">${cards.join('')}</div></div>`;
    });
    const key = KEY.map(state => `<span><span class="dot ${STATES[state].dot}"></span>${STATES[state].word}</span>`).join('');
    return `<h2 class="t-sect" id="pl-waves">Waves <span class="doc-n">${waves.length}</span></h2>\n<p class="t-meta">${escapeHtml(line)}</p>\n<div class="wv">${rowsHtml.join('\n')}</div>\n<div class="t-meta wv-leg">${key}</div>`;
  }

  function groupsView() {
    const parts = [`<h2 class="t-sect" id="${attr(groupsId)}">Task groups <span class="doc-n">${plan.groups.length}</span></h2>`];
    if (before.length) parts.push(blocksHtml(before, options));
    if (!depsOk) parts.push(`<p class="t-meta">Shown as written: this view needs ${escapeHtml(PLAN_WORDS.dependencies)}.</p>`);
    if (moment !== 'plan') parts.push('<p class="t-meta">Open: a group that is running, was sent back, or holds a skipped step. Every other group is one closed row.</p>');
    const list = plan.groups.map(group => {
      const card = cardHtml(group);
      if (open(group)) return card;
      const state = STATES[stateOf(group)];
      const at = atOf(group);
      const end = [`${state.word}${at ? timeHtml(at, ' ') : ''}`, counted(group.steps.length, 'step', 'steps'), group.facts.tier].filter(Boolean).join(' · ');
      return `<details class="tg-fold"><summary class="fold tg-closed"><span class="caret">▸</span><span class="dot ${state.dot}"></span><span class="tg-w"><b>${escapeHtml(group.id)}</b> ${inlineHtml(group.title, noLinks)}</span><span class="end">${end}</span></summary>\n${card}\n</details>`;
    });
    parts.push(`<div class="tg-list">\n${list.join('\n')}\n</div>`);
    if (after.length) parts.push(blocksHtml(after, options));
    return parts.join('\n');
  }

  function cardHtml(group) {
    const stateKey = stateOf(group);
    const state = STATES[stateKey];
    const at = atOf(group);
    const inWaves = waves.filter(wave => wave.groups.some(id => keyOf(id) === keyOf(group.id)));
    const wave = inWaves.length ? inWaves[inWaves.length - 1].wave : null;
    const stamp = at ? timeHtml(at, stateKey === 'running' ? ' since ' : ' ') : '';
    const skipped = group.steps.filter(step => step.task === 'struck').length;
    const strip = `<div class="tg-strip"><span class="over">Group ${escapeHtml(group.id)}${wave === null ? '' : ` · wave ${wave}`} · ${state.word}${stamp}</span>${skipped ? `<span class="pill">${counted(skipped, 'step', 'steps')} skipped</span>` : ''}</div>`;

    const meta = [];
    if (group.facts.tier) meta.push(`<span class="pill">${escapeHtml(group.facts.tier)}</span>`);
    const written = group.facts.written;
    if (group.facts.deps !== null) {
      const links = group.facts.deps.map(id => byKey.get(keyOf(id))).filter(Boolean).map(dep => `<a href="#${attr(dep.heading.id)}">${escapeHtml(dep.id)}</a>`);
      meta.push(`<span>after ${links.length ? links.join(' ') : 'nothing'}</span>`);
    } else if (written.Dependencies !== null) meta.push(`<span>after ${escapeHtml(plainText(written.Dependencies))}</span>`);
    if (group.facts.serves !== null) {
      const specHref = specPage();
      const links = group.facts.serves.map(id => (specHref
        ? `<span class="fam-link" data-kind="page" data-href="${attr(`${specHref}#sp-req-${id}`)}">${escapeHtml(id)}</span>`
        : escapeHtml(id)));
      meta.push(`<span>serves requirements ${links.length ? links.join(' ') : 'none'}</span>`);
    } else if (written.Serves !== null) meta.push(`<span>serves requirements ${escapeHtml(plainText(written.Serves))}</span>`);

    const lastRevert = [...reverts].reverse().find(entry => entry.key === keyOf(group.id));
    const why = stateKey === 'reverted' && lastRevert
      ? `<div class="tg-why t-body"><b>Sent back${timeHtml(lastRevert.at, ' at ')}.</b> The work log records: ${escapeHtml(lastRevert.reason)}</div>`
      : '';

    const stepItems = group.steps.map(step => {
      const said = html => (step.cases.length ? `<div class="tg-tx">${html}${blocksHtml(step.cases, options)}</div>` : `<span class="tg-tx">${html}</span>`);
      if (step.task === 'struck') {
        const found = /^([\s\S]*?)\s*SKIPPED:\s*([\s\S]+)$/.exec(step.text);
        const what = found ? found[1].trim() : step.text;
        const reason = found ? found[2].trim() : '';
        return `<li class="skipped"><span class="tg-mk"><span class="tg-box" data-mark="struck">–</span><span>${escapeHtml(step.label)}</span></span>${said(`${what ? `<span class="tg-what">${inlineHtml(what, options)}</span>` : ''}<span class="t-meta">Skipped: ${inlineHtml(reason, options)}</span>`)}</li>`;
      }
      const box = step.task === 'done' ? '<span class="tg-box ok" data-mark="done">☑</span>' : '<span class="tg-box" data-mark="open">☐</span>';
      return `<li><span class="tg-mk">${box}<span>${escapeHtml(step.label)}</span></span>${said(inlineHtml(step.text, options))}</li>`;
    });
    const stepsHtml = `<div><div class="over">Steps ${group.steps.length}</div><ul class="tg-steps">${stepItems.join('')}</ul></div>`;

    const factsParts = [];
    const list = group.facts.files;
    if (list !== null) {
      const item = entry => `<li><code>${escapeHtml(entry)}</code></li>`;
      const shown = list.slice(0, FILES_SHOWN).map(item);
      if (list.length > FILES_SHOWN) {
        shown.push(`<li><details class="tg-more"><summary><span class="caret">▸</span> ${list.length - FILES_SHOWN} more</summary><ul class="tg-files">${list.slice(FILES_SHOWN).map(item).join('')}</ul></details></li>`);
      }
      factsParts.push(`<div><div class="over">Files${list.length ? ` ${list.length}` : ''}</div>${list.length ? `<ul class="tg-files">${shown.join('')}</ul>` : '<p class="t-meta">None</p>'}</div>`);
    } else if (written['Files to Modify'] !== null) {
      factsParts.push(`<div><div class="over">Files</div><p class="t-meta">${inlineHtml(written['Files to Modify'], options)}</p></div>`);
    }
    if (group.criteria) {
      factsParts.push(`<div><div class="over">Acceptance criteria ${group.criteria.items.length}</div>${blocksHtml([group.criteria], options)}</div>`);
    }
    const two = `<div class="tg-two">${stepsHtml}${factsParts.length ? `<div class="tg-facts">${factsParts.join('')}</div>` : ''}</div>`;
    const notes = group.notes.length
      ? `<details class="tg-notes"><summary class="fold"><span class="caret">▸</span><span class="doc-w">Notes</span></summary><div class="foldbody">\n${blocksHtml(group.notes, options)}\n</div></details>`
      : '';

    const title = `<h3 class="t-sect" id="${attr(group.heading.id)}">${inlineHtml(group.title, noLinks)}</h3>`;
    return `<article class="tg-card ${state.cls}">\n${strip}\n<div class="tg-body">\n${title}\n${meta.length ? `<div class="tg-meta">${meta.join('')}</div>\n` : ''}${why ? `${why}\n` : ''}${two}\n${notes}\n</div>\n</article>`;
  }

  /** The specification's page from this page, when the run draws one beside the plan; else null. */
  function specPage() {
    if (!run || !run.pages || !run.document) return null;
    const from = path.posix.dirname(run.document);
    const spec = path.posix.join(from, 'spec.md');
    if (!run.pages.has(spec)) return null;
    return path.posix.relative(from, spec.replace(/\.md$/, '.html'));
  }
}
