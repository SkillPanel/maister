// family:bar
/*
 * The family's script. It defines one global, MAISTER_FAMILY, and starts by itself only on a page
 * whose <body> carries data-fam-name, which a drawn document page and a filled explainer do. A page
 * is complete with no script: this only draws the bar (the run's title, the page's name, the "Pages"
 * control and the light and dark switch), adds the dark side when the system is set to dark, marks
 * the contents entry of the section being read and shows that entry's third-level headings alone,
 * rewrites each <time> to the reader's local time and opens every fold for printing. It reads the
 * run's data once by a script element, the way the dashboard reads it: when the data lists the run's
 * pages, the title links to the dashboard, the menu lists the pages and the spans naming a sibling
 * page or file become links; when it does not, each link to a sibling file becomes plain text. On
 * the implementation plan's page it also hides the "Progress as recorded" line and reloads the page
 * once the run's progress has moved. Anywhere else it starts nothing until its caller calls
 * MAISTER_FAMILY.bar(options). It fetches nothing, keeps nothing and makes no network call.
 */
var MAISTER_FAMILY = (function () {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** The dark side when the system is set to dark; the page is light otherwise, and nothing is stored. */
  function setSide(root) {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) root.classList.add('dark');
  }

  /** The bar drawn so far, whether the first call has set the side, and whether the pages menu is open. */
  var drawn = { bar: null, sided: false, open: false, close: null, anchor: null, listening: false };

  function part(doc, tag, cls, text) {
    var el = doc.createElement(tag);
    el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  /** Whether the run's data lists its pages, which is how a page tells its siblings are there. */
  function hasPages(data) {
    return !!(data && Object.prototype.toString.call(data.pages) === '[object Array]');
  }

  /**
   * The pages menu's lines from the data's `pages`, written entries only, in their order: the
   * dashboard; each phase's title as a group label over its document rows; the group
   * "Explainers"; the group "Mockups". A line is `{group}` or `{name, href, current}`, `current`
   * on the row whose address is `page`.
   */
  function menuOf(data, page) {
    var lines = [];
    if (!hasPages(data)) return lines;
    var titles = {};
    var phases = data.phases || [];
    for (var i = 0; i < phases.length; i++) {
      if (phases[i] && phases[i].id !== undefined) titles[phases[i].id] = phases[i].name || phases[i].id;
    }
    var label = null;
    for (var j = 0; j < data.pages.length; j++) {
      var entry = data.pages[j];
      if (!entry || !entry.written || typeof entry.href !== 'string') continue;
      var group = null;
      if (entry.kind === 'explainer') group = 'Explainers';
      else if (entry.kind === 'mockups') group = 'Mockups';
      else if (entry.kind !== 'dashboard') group = titles[entry.phase] || entry.phase || '';
      if (group !== null && group !== label) lines.push({ group: group });
      label = group;
      lines.push({ name: entry.name || entry.href, href: entry.href, current: entry.href === page });
    }
    return lines;
  }

  /** The prefix that turns an address from the run directory into one from this page: the dashboard's folder. */
  function prefixOf(home) {
    if (typeof home !== 'string' || home === '') return '';
    var at = home.lastIndexOf('/');
    return at === -1 ? '' : home.slice(0, at + 1);
  }

  /** Whether `node` is `el` or sits inside it. */
  function inside(node, el) {
    for (var at = node; at; at = at.parentNode) {
      if (at === el) return true;
    }
    return false;
  }

  /**
   * The "Pages" control and its menu, closed unless it was open before this draw. The menu takes
   * the keys its role names: opened by the control, or by the down arrow on it, it puts the focus
   * on its first row, and on its last when the up arrow opened it; the arrows move between the
   * rows and go round the ends, Home and End go to the first and the last row, Space follows a row
   * as Enter does, Tab closes the menu and moves on, and Escape closes it with the focus back on
   * the control, as closing it by the control does; a click anywhere outside the control and the menu
   * closes it and leaves the focus where the click put it.
   */
  function pagesControl(doc, lines, prefix) {
    var anchor = part(doc, 'div', 'fam-anchor');
    var button = part(doc, 'button', 'fam-pages', 'Pages ');
    button.setAttribute('type', 'button');
    button.setAttribute('aria-haspopup', 'true');
    button.appendChild(part(doc, 'span', 'fam-caret', '▾'));
    var menu = part(doc, 'div', 'fam-menu');
    menu.setAttribute('role', 'menu');
    var rows = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.group !== undefined) {
        menu.appendChild(part(doc, 'div', 'fam-group', line.group));
        continue;
      }
      var row = part(doc, 'a', line.current ? 'fam-row fam-cur' : 'fam-row', line.name);
      row.setAttribute('href', prefix + line.href);
      row.setAttribute('role', 'menuitem');
      row.setAttribute('tabindex', '-1');
      if (line.current) {
        row.setAttribute('aria-current', 'page');
        row.appendChild(part(doc, 'span', 'fam-end', 'this page'));
      }
      rows.push(row);
      menu.appendChild(row);
    }
    function show(open) {
      drawn.open = open;
      menu.hidden = !open;
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    /** The focus on the row at `at`, counted round the ends. */
    function reach(at) {
      if (rows.length) rows[(at + rows.length) % rows.length].focus();
    }
    drawn.close = function () {
      if (drawn.open) show(false);
    };
    drawn.anchor = anchor;
    show(drawn.open);
    button.addEventListener('click', function () {
      show(!drawn.open);
      if (drawn.open) reach(0);
      else button.focus();
    });
    anchor.addEventListener('keydown', function (event) {
      var key = event ? event.key : '';
      var open = drawn.open;
      var on = rows.indexOf(doc.activeElement);
      if (key === 'Tab') {
        if (open) show(false);
        return;
      }
      if (key === 'Escape' && open) {
        show(false);
        button.focus();
      } else if (key === 'ArrowDown' || key === 'ArrowUp') {
        var step = key === 'ArrowDown' ? 1 : -1;
        if (!open) show(true);
        reach(on === -1 ? (step === 1 ? 0 : -1) : on + step);
      } else if (key === 'Home' && open) reach(0);
      else if (key === 'End' && open) reach(-1);
      else if ((key === ' ' || key === 'Spacebar') && on !== -1) rows[on].click();
      else return;
      // The key was the menu's: the page does not scroll by it, and nothing around the bar takes it too.
      event.preventDefault();
      event.stopPropagation();
    });
    anchor.appendChild(button);
    anchor.appendChild(menu);
    return anchor;
  }

  /**
   * What in the bar holds the focus, to hand it back once the bar is drawn again: the element's
   * class, its address when it is a link, and how far the menu is scrolled; null when the focus
   * is anywhere else.
   */
  function heldIn(doc, el) {
    var at = doc.activeElement;
    if (!el || !at || at === el || !inside(at, el)) return null;
    var cls = String(at.className).split(' ')[0];
    if (!cls) return null;
    var menu = el.querySelector('.fam-menu');
    return { cls: cls, href: at.getAttribute('href'), top: menu ? menu.scrollTop : 0 };
  }

  /**
   * The focus handed back after a draw, the page left where it is scrolled: to the same menu row
   * by its address, and to the menu's first row when that row is no longer listed; to the title,
   * the control or the switch when one of them held it.
   */
  function handBack(el, held) {
    var menu = el.querySelector('.fam-menu');
    if (menu && held.top) menu.scrollTop = held.top;
    var same = el.querySelectorAll('.' + held.cls);
    var to = same[0] || null;
    for (var i = 0; i < same.length; i++) {
      if (same[i].getAttribute('href') === held.href) to = same[i];
    }
    if (to) to.focus({ preventScroll: true });
  }

  /**
   * The bar at the top of the page: the run's title, the page's name, the "Pages" control and the
   * light and dark switch. `options` are `data` (the run's data, or null), `name` (the page's
   * name), `title` (the run's title, else the data's), `page` and `home` (the page's address and
   * the dashboard's: `page` from the run directory, `home` from this page) and `theme` (false
   * draws no switch). Once `data` lists the run's pages the title links to `home`, when there is
   * one, and the menu lists the pages; before that the title is text and the control is absent.
   * Called again it draws the bar again in place, the menu as open as it was and the focus where
   * it was: on the same row of the menu, or on its first row when that row is gone. The first
   * call sets the dark side by the system's setting; the switch changes the page while it is open
   * and stores nothing. Inside another page's frame the bar is the "Pages" control only.
   */
  function bar(options) {
    var opts = options || {};
    var doc = document;
    var root = doc.body;
    if (!drawn.sided) {
      drawn.sided = true;
      setSide(root);
    }
    var data = opts.data || null;
    var listed = hasPages(data);
    var framed = window.self !== window.top;
    if (framed && !listed) return null;
    var title = opts.title || (data && data.task && data.task.title) || opts.name || '';
    var el = drawn.bar;
    if (!el) {
      el = part(doc, 'div', 'fam-bar');
      root.insertBefore(el, root.firstChild);
      drawn.bar = el;
    }
    if (!drawn.listening) {
      drawn.listening = true;
      // A click anywhere outside the control and its menu closes the menu; the focus stays where the click put it.
      window.addEventListener('click', function (event) {
        if (drawn.open && drawn.close && !(event && inside(event.target, drawn.anchor))) drawn.close();
      });
    }
    var held = heldIn(doc, el);
    el.className = framed ? 'fam-bar fam-slim' : 'fam-bar';
    el.textContent = '';
    var prefix = prefixOf(opts.home);
    if (framed) {
      el.appendChild(pagesControl(doc, menuOf(data, opts.page), prefix));
      el.appendChild(part(doc, 'span', 'fam-grow'));
      if (held) handBack(el, held);
      return el;
    }
    var home = listed && typeof opts.home === 'string' && opts.home !== '';
    var run = part(doc, home ? 'a' : 'span', 'fam-run', title);
    if (home) run.setAttribute('href', opts.home);
    el.appendChild(run);
    if (opts.name && opts.name !== title) {
      el.appendChild(part(doc, 'span', 'fam-sep', '›'));
      el.appendChild(part(doc, 'span', 'fam-here', opts.name));
    }
    if (listed) el.appendChild(pagesControl(doc, menuOf(data, opts.page), prefix));
    el.appendChild(part(doc, 'span', 'fam-grow'));
    if (opts.theme !== false) {
      var flip = part(doc, 'button', 'fam-switch', '\u25D0');
      flip.setAttribute('type', 'button');
      flip.setAttribute('aria-label', 'Light or dark');
      flip.setAttribute('title', 'Light or dark');
      flip.addEventListener('click', function () {
        root.classList.toggle('dark');
      });
      el.appendChild(flip);
    }
    if (held) handBack(el, held);
    return el;
  }

  function two(n) {
    return n < 10 ? '0' + n : String(n);
  }

  /** Each <time datetime> as the reader's local "D Mon, HH:MM", without the zone. */
  function localTimes(doc) {
    var times = doc.querySelectorAll('time[datetime]');
    for (var i = 0; i < times.length; i++) {
      var at = new Date(times[i].getAttribute('datetime'));
      if (isNaN(at.getTime())) continue;
      times[i].textContent = at.getDate() + ' ' + MONTHS[at.getMonth()] + ', ' + two(at.getHours()) + ':' + two(at.getMinutes());
    }
  }

  /**
   * The contents entry of the section being read is marked, and only its third-level headings
   * show; with no script every entry shows its own.
   */
  function markContents(doc) {
    var toc = doc.querySelector('.fs-toc');
    if (!toc) return;
    var rows = toc.querySelectorAll('a.row[data-section]');
    var subs = toc.querySelectorAll('a.row[data-under]');
    var heads = [];
    for (var i = 0; i < rows.length; i++) {
      var head = doc.getElementById(rows[i].getAttribute('data-section'));
      if (head) heads.push({ row: rows[i], head: head, id: rows[i].getAttribute('data-section') });
    }
    if (!heads.length) return;
    var current = null;
    function update() {
      var at = heads[0];
      for (var j = 0; j < heads.length; j++) {
        if (heads[j].head.getBoundingClientRect().top <= 80) at = heads[j];
      }
      if (at === current) return;
      current = at;
      for (var k = 0; k < heads.length; k++) heads[k].row.classList.toggle('cur', heads[k] === at);
      for (var m = 0; m < subs.length; m++) subs[m].hidden = subs[m].getAttribute('data-under') !== at.id;
    }
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
  }

  /** Every fold opened for printing, and closed again after, as each was. */
  function foldsForPrint(doc) {
    var opened = [];
    window.addEventListener('beforeprint', function () {
      var folds = doc.querySelectorAll('details:not([open])');
      for (var i = 0; i < folds.length; i++) {
        folds[i].open = true;
        opened.push(folds[i]);
      }
    });
    window.addEventListener('afterprint', function () {
      while (opened.length) opened.pop().open = false;
    });
  }

  /**
   * The progress a plan's page is drawn with, from the run's data: the implementation phase's count
   * of groups done and the last wave started, as "<done>:<wave>"; null when no phase carries one.
   */
  function progressOf(data) {
    var phases = data && data.phases;
    if (!phases || !phases.length) return null;
    for (var i = 0; i < phases.length; i++) {
      var p = phases[i] && phases[i].progress;
      if (!p || typeof p.groups_done !== 'number') continue;
      var last = 0;
      var waves = p.waves || [];
      for (var j = 0; j < waves.length; j++) {
        if (waves[j] && waves[j].started !== null && waves[j].wave > last) last = waves[j].wave;
      }
      return p.groups_done + ':' + last;
    }
    return null;
  }

  /** The run's data read once, by a script element for <root>/dashboard-data.js; `done` gets it, or null. */
  function readData(doc, root, done) {
    var tag = doc.createElement('script');
    tag.src = root + '/dashboard-data.js?t=' + Date.now();
    tag.onload = function () {
      tag.remove();
      done(window.MAISTER_DATA || null);
    };
    tag.onerror = function () {
      tag.remove();
      done(null);
    };
    doc.body.appendChild(tag);
  }

  /**
   * On the plan's page: the "Progress as recorded" line hidden, the run's data read every five
   * seconds, and the page reloaded when the progress there no longer matches the page's own, since
   * the engine has by then drawn the page again.
   */
  function followProgress(doc) {
    var drawn = doc.body.getAttribute('data-fam-progress');
    if (drawn === null) return;
    var lines = doc.querySelectorAll('.pl-asof');
    for (var i = 0; i < lines.length; i++) lines[i].hidden = true;
    var root = doc.body.getAttribute('data-fam-root') || '.';
    setInterval(function () {
      readData(doc, root, function (data) {
        var now = progressOf(data);
        if (now !== null && now !== drawn) window.location.reload();
      });
    }, 5000);
  }

  /**
   * Whether an address leads to a sibling file: a relative path, neither an in-page anchor nor
   * an address with a scheme (a web address among them), nor one from the root of a host.
   */
  function isSibling(href) {
    if (typeof href !== 'string') return false;
    var value = href.replace(/^\s+|\s+$/g, '');
    if (value === '' || value.charAt(0) === '#' || value.charAt(0) === '/' || value.charAt(0) === '\\') return false;
    return !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value);
  }

  /** One element put in place of another, the old one's children moved into it. */
  function swap(old, el) {
    while (old.firstChild) el.appendChild(old.firstChild);
    old.parentNode.replaceChild(el, old);
  }

  /** A span carrying a link turned into the link, in a new tab with the new-tab mark. */
  function linkSpan(doc, span) {
    var a = part(doc, 'a', span.className);
    a.setAttribute('href', span.getAttribute('data-href'));
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener');
    swap(span, a);
    a.appendChild(doc.createTextNode(' '));
    a.appendChild(part(doc, 'span', 'fam-nt', '↗'));
  }

  /** The spans of the given kinds turned into links. */
  function linkSpans(doc, kinds) {
    var spans = doc.querySelectorAll('span.fam-link[data-href]');
    for (var i = 0; i < spans.length; i++) {
      if (kinds.indexOf(spans[i].getAttribute('data-kind')) !== -1) linkSpan(doc, spans[i]);
    }
  }

  /** Each link to a sibling file turned into its own text, for a page that cannot tell its siblings are there. */
  function plainSiblings(doc) {
    var links = doc.querySelectorAll('a[href]');
    for (var i = 0; i < links.length; i++) {
      if (isSibling(links[i].getAttribute('href'))) swap(links[i], part(doc, 'span', 'fs-plain'));
    }
  }

  function start() {
    var doc = document;
    var body = doc.body;
    var root = body.getAttribute('data-fam-root');
    var facts = {
      data: null,
      name: body.getAttribute('data-fam-name'),
      title: body.getAttribute('data-fam-title'),
      page: body.getAttribute('data-fam-page'),
      home: root === null ? null : root + '/dashboard.html',
    };
    bar(facts);
    linkSpans(doc, ['web']);
    localTimes(doc);
    markContents(doc);
    foldsForPrint(doc);
    followProgress(doc);
    function arrived(data) {
      if (!hasPages(data)) {
        plainSiblings(doc);
        return;
      }
      facts.data = data;
      bar(facts);
      linkSpans(doc, ['page', 'file', 'source']);
    }
    if (root === null) arrived(null);
    else readData(doc, root, arrived);
  }

  if (typeof document !== 'undefined' && document.body && document.body.hasAttribute('data-fam-name')) start();

  return { start: start, bar: bar, progressOf: progressOf, menuOf: menuOf, isSibling: isSibling };
})();
// /family:bar

/*
 * The workflow dashboard's own code. It reads the run's data from dashboard-data.js beside the page
 * by adding a script element every five seconds and, when the data changed, draws the page from it
 * alone and the family's bar with it. It makes no network call and stores nothing; open rows, open
 * folds and the open description are kept only while the page is open. This file is maintained in the plugin's
 * orchestrator-framework assets and copied into each run; do not edit a run's copy.
 */

let lastSnapshot = null;   // the data last drawn, as JSON: a change is a change of content
let lastChangeTs = 0;      // when the data last changed
let lastReadTs = 0;        // when the data file was last read
let lastData = null;
const openPhases = new Set();     // rows a reader opened
const closedPhases = new Set();   // rows a reader closed that open by default
const openSkips = new Set();      // folds of skipped phases a reader opened, by their first phase
let descOpen = false;
let docsOpen = false;             // the documents card, once a reader opened it

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fileName(p) { const seg = String(p).split("/"); return seg[seg.length - 1]; }
function list(value) { return Array.isArray(value) ? value : []; }
function plural(n, one, many) { return n + " " + (n === 1 ? one : (many || one + "s")); }

/* Risks and decisions arrive typed ({risk, tag, change}, {decision, by}); a data
   file projected before they were is still read, as plain strings. */
function riskOf(r) {
  if (r && typeof r === "object") return { risk: r.risk || "", tag: r.tag || "open", change: r.change || null, step: r.step_title || r.step || null, accepted: r.tag === "tradeoff" && !!r.accepted, said: r.said || null, choice: r.tag === "open" && r.choice === true, holds: (r.tag || "open") === "open" ? r.holds || null : null };
  const text = String(r);
  return { risk: text, tag: (/^resolved:/i.test(text.trim()) || /\(resolved\b/i.test(text)) ? "resolved" : "open", change: null };
}
function isResolvedRisk(r) { return riskOf(r).tag === "resolved"; }
const TAG_ORDER = ["stop", "open", "later", "tradeoff", "followup", "resolved"];
const TAG_LABEL = { stop: "stop", open: "open", later: "later", tradeoff: "trade-off", followup: "follow-up", resolved: "resolved" };
const TAG_TONE = { stop: "crit", open: "warn", later: "info", resolved: "ok" };
const SOURCE_LABEL = { run: "Analysis", audit: "Audit", default: "Default", operator: "You", config: "Project config", workflow: "Workflow default" };
/* A question a host answered while nobody was there: the host's own name, by its actor id. */
const HOST_LABEL = { copilot: "Copilot" };
/* A triage class as a reader names it, by the policy's class id; an unknown id reads as itself. */
const CLASS_WORDS = { "decide-alone": "the run decides it alone", record: "recorded for you", consult: "needs advice", approve: "needs your approval" };
/* What an open point holds up: what must be settled first comes first, one that says nothing last. */
const HOLDS_ORDER = ["now", "next", null];
const HOLDS_LABEL = { now: "settle first", next: "settle before the next step" };
function riskRank(a, b) {
  return (TAG_ORDER.indexOf(a.tag) - TAG_ORDER.indexOf(b.tag)) || (HOLDS_ORDER.indexOf(a.holds || null) - HOLDS_ORDER.indexOf(b.holds || null));
}
function byTag(risks) {
  return risks.map(riskOf).sort(riskRank);
}
function riskHtml(r) {
  /* A later item names the step of the run that settles it. */
  const label = (r.accepted ? "accepted" : r.choice ? "open choice" : TAG_LABEL[r.tag] || r.tag) + (r.tag === "later" && r.step ? ": " + r.step : "") + (HOLDS_LABEL[r.holds] ? " · " + HOLDS_LABEL[r.holds] : "");
  return '<span class="pill' + (TAG_TONE[r.tag] ? " " + TAG_TONE[r.tag] : "") + '">' + esc(label) + '</span> ' + esc(r.risk) +
    (r.change ? ' <span class="dim">→ ' + esc(r.change) + '</span>' : "") + (r.said ? ' <span class="dim">— ' + esc(r.said) + '</span>' : "");
}
/* A fix the run applied without asking, {finding, change} or a string: what was wrong → what changed. */
function fixHtml(f) {
  if (typeof f === "string") return esc(f);
  const finding = f.finding || f.issue || f.description || "";
  const change = f.change || f.fix || "";
  if (finding && change) return esc(finding) + ' <span class="dim">→ ' + esc(change) + '</span>';
  return esc(finding || change || JSON.stringify(f));
}
/* A relayed answer names the person it came from: "lee (via dana)", or "lee" when nothing says who passed it on. */
function onBehalf(name, via) {
  return typeof name === "string" && name.trim() ? name.trim() + (via && via !== "operator" ? " (via " + via + ")" : "") : null;
}
function sourceChip(x) {
  if (!x || typeof x !== "object" || !SOURCE_LABEL[x.by]) return "";
  if (x.by === "run" && x.actor && x.actor.kind === "host") return '<span class="src host">' + esc(HOST_LABEL[x.actor.id] || x.actor.id || "Host") + '</span>';
  const named = x.answered_by && x.answered_by !== "operator" ? x.answered_by : null;
  const who = x.by === "operator" ? (onBehalf(x.on_behalf_of, named) || named || SOURCE_LABEL[x.by]) : SOURCE_LABEL[x.by];
  return '<span class="src ' + esc(x.by) + '">' + esc(who) + '</span>';
}
/* A choice the run held for approval: "Approved by …" once a checkpoint approved it, else "Held", or
   "Held — no choice yet" for a question no choice was taken for; then its class. */
function triageMarks(x) {
  if (!x || typeof x !== "object") return "";
  const t = x.triage && typeof x.triage === "object" ? x.triage : {};
  let html = "";
  if (x.approved && typeof x.approved === "object") html += '<span class="src approved">Approved by ' + esc(onBehalf(x.approved.on_behalf_of, x.approved.by) || (x.approved.by && x.approved.by !== "operator" ? x.approved.by : "you")) + '</span>';
  else if (t.held === true) html += '<span class="src held">' + (x.no_choice === true ? "Held — no choice yet" : "Held") + '</span>';
  if (typeof t.class === "string" && t.class) html += '<span class="src cls">' + esc(Object.prototype.hasOwnProperty.call(CLASS_WORDS, t.class) ? CLASS_WORDS[t.class] : t.class) + '</span>';
  return html;
}
/* An answer an earlier attempt gave to a question asked again: shown as history, never counted. One a person took back is credited to nobody. */
function earlierNote(x) {
  if (x && x.taken_back) return ' <span class="pill">on record before, taken back</span>';
  return x && x.earlier ? ' <span class="pill">earlier answer' + (x.attempt ? ' · attempt ' + esc(x.attempt) : '') + '</span>' : '';
}

/* ===== times: every one shown is elapsed or a moment that passed ===== */

function two(n) { return n < 10 ? "0" + n : String(n); }
function stampOf(value) { const at = Date.parse(value); return isNaN(at) ? null : at; }
/* A moment as the reader's local "D Mon, HH:MM". */
function fmtWhen(value) {
  const at = stampOf(value);
  if (at === null) return null;
  const d = new Date(at);
  return d.getDate() + " " + MONTHS[d.getMonth()] + ", " + two(d.getHours()) + ":" + two(d.getMinutes());
}
/* A moment's clock time, "HH:MM", or the stamp as written when it is not a time. */
function fmtClock(value) {
  const at = stampOf(value);
  if (at === null) return String(value);
  const d = new Date(at);
  return two(d.getHours()) + ":" + two(d.getMinutes());
}
/* A span of time in words: "6 min", "1 h 12 min". */
function fmtSpan(ms) {
  if (!(ms >= 0)) return null;
  const m = Math.floor(ms / 60000);
  if (m < 1) return "under a minute";
  if (m < 60) return m + " min";
  return Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : "");
}
/* A phase's duration as its row shows it: "43m", "1h 12m". */
function fmtDur(ms) {
  if (!(ms > 0)) return null;
  const m = Math.round(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return m + "m";
  return Math.floor(m / 60) + "h " + (m % 60) + "m";
}
/* How long ago the data last changed: "4 s ago", "3 min ago". */
function fmtAgo(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return s + " s ago";
  const m = Math.round(s / 60);
  if (m < 60) return m + " min ago";
  return Math.round(m / 60) + " h ago";
}
/* An elapsed time kept current while the page is open, from its first stamp. */
function elapsed(since, now) {
  const at = stampOf(since);
  return '<span class="db-elapsed" data-since="' + esc(since) + '">' + esc(fmtSpan(at === null ? NaN : now - at) || "") + '</span>';
}

/* ===== the data's parts ===== */

function phasesOf(d) { return list(d && d.phases); }
function isEnded(ph) { return ph.status === "completed" || ph.status === "skipped" || ph.status === "failed"; }
function doneCount(phases) { return phases.filter(p => p.status === "completed").length; }
/* The count of phases: those completed of the whole, then the skipped and the stopped (a stopped phase reaches the page as skipped with stopped: true). */
function countText(phases, unit) {
  const stopped = phases.filter(p => p.status === "skipped" && p.stopped === true).length;
  const skipped = phases.filter(p => p.status === "skipped").length - stopped;
  return doneCount(phases) + " of " + phases.length + (unit ? " " + unit : "") +
    (skipped ? " · " + skipped + " skipped" : "") + (stopped ? " · " + stopped + " stopped" : "");
}
function phaseName(d, id) { const ph = phasesOf(d).find(p => p.id === id); return ph ? (ph.name || ph.id) : id; }
function pagesOf(d) { return list(d && d.pages).filter(p => p && typeof p === "object" && typeof p.href === "string"); }
function pageAt(d, suffix) { return pagesOf(d).find(p => p.written && p.href.split("#")[0].endsWith(suffix)) || null; }

/* md links always open in a new tab (the dashboard stays put) */
function aLink(href, text, cls) {
  return '<a href="' + esc(href) + '" target="_blank" rel="noopener"' + (cls ? ' class="' + cls + '"' : '') + '>' + text + '</a>';
}
function pageLink(href, name) { return aLink(href, esc(name) + ' <span class="fs-nt">↗</span>'); }
/* Whether the run has ended: a document it left unwritten stays so. */
function runEnded(d) { const s = (d && d.task || {}).status; return s === "completed" || s === "stopped" || s === "failed"; }
/* Whether the page names the main result: only once the run is done, so a document written early is never called the result of work still going. */
function showsMain(d) { return (d && d.task || {}).status === "completed"; }
function notWritten(page, ended) { return esc(page.name) + (ended ? ' — not written' : ' — not written yet'); }

function findArtifact(phases, suffix) {
  for (const ph of phases) {
    for (const a of (ph.artifacts || [])) {
      if (a && a.path && String(a.path).endsWith(suffix)) return { art: a, phase: ph };
    }
  }
  return null;
}

function findAbsence(phases, suffix) {
  for (const ph of phases) {
    for (const x of (ph.absent || [])) {
      if (x && x.path && String(x.path).endsWith(suffix)) return x;
    }
  }
  return null;
}

/* The wave the implementation is at: the running wave while one runs, else the last finished one; null when neither is known. */
function shownWave(p) {
  const given = w => w != null && w !== "";
  return given(p.running_wave) ? p.running_wave : given(p.current_wave) ? p.current_wave : null;
}

/* interior progress reported by the skill owning a long phase; absent on older data files */
function progressLine(ph) {
  const p = ph.progress;
  if (!p || !(p.groups_total > 0)) return null;
  const done = p.groups_done > 0 ? p.groups_done : 0;
  const wave = shownWave(p);
  return done + "/" + p.groups_total + " groups" + (wave != null ? " · wave " + wave : "");
}

function progressNotes(ph) {
  const p = ph.progress || {};
  const out = [];
  for (const s of list(p.skipped)) out.push({ kind: "skipped", text: s });
  for (const r of list(p.reverted)) out.push({ kind: "sent back", text: r });
  return out;
}

/* The mockups folder a mockups page lives in, so the files it registered are its own. */
function mockupFolder(href) {
  const file = href.split("#")[0];
  const at = file.indexOf("/versions/");
  return at >= 0 ? file.slice(0, at) : file.slice(0, file.lastIndexOf("/"));
}

/* Whether a registered file is one of the pages the data lists: the page itself, its document's, or a mockups folder's. */
function coveredBy(d, ph, a) {
  return pagesOf(d).some(p => p.href === a.html || p.href.split("#")[0] === a.path ||
    (p.kind === "mockups" && p.phase === ph.id && (a.path === mockupFolder(p.href) || String(a.path).indexOf(mockupFolder(p.href) + "/") === 0)));
}

/* ===== the lead band ===== */

function phaseStrip(phases) {
  const pct = phases.length ? Math.round(doneCount(phases) / phases.length * 100) : 0;
  const cells = phases.map(p => '<i class="' + ({ completed: "ok", skipped: "skip", in_progress: "run", failed: "crit" }[p.status] || "") + '"></i>').join("");
  return '<div class="strip" title="' + pct + '% of phases">' + cells + '<span class="t-meta db-pct">' + pct + '%</span></div>';
}

const GROUP_TONE = { done: "ok", skipped: "skip", running: "run", reverted: "warn" };
function words(ids) { return ids.length < 2 ? ids.join("") : ids.slice(0, -1).join(", ") + " and " + ids[ids.length - 1]; }

/* The implementation phase's groups and the wave sentence, each part only when the data holds it. */
function waveParts(d, ph) {
  const p = ph.progress;
  if (!p || !Array.isArray(p.groups) || !p.groups.length) return "";
  const strip = '<div class="strip db-groups">' + p.groups.map(g => '<i class="' + (GROUP_TONE[g.state] || "") + '" title="Group ' + esc(g.group) + '"></i>').join("") + '</div>';
  const said = [];
  const wave = shownWave(p);
  const lead = wave != null && p.waves_total > 0 ? '<b>Wave ' + esc(wave) + ' of ' + esc(p.waves_total) + '.</b> ' : "";
  const running = p.groups.filter(g => g.state === "running").map(g => String(g.group));
  if (running.length === 1) said.push("Group " + esc(running[0]) + " is running");
  if (running.length > 1) said.push("Groups " + esc(words(running)) + " are running side by side");
  const back = p.groups.filter(g => g.state === "reverted").map(g => "group " + esc(g.group) + " was sent back" + (g.at ? " at " + esc(fmtClock(g.at)) : ""));
  if (back.length) said.push(back.join(", "));
  let text = said.length ? said.join("; ") + ". " : "";
  text = text.charAt(0).toUpperCase() + text.slice(1);
  const count = p.groups_total > 0 ? esc(p.groups_done > 0 ? p.groups_done : 0) + " of " + esc(p.groups_total) + " groups are done. " : "";
  const plan = pageAt(d, "implementation-plan.html");
  return strip + '<p class="t-body">' + lead + text + count + (plan ? pageLink(plan.href, plan.name) : "") + '</p>';
}

/* A gate's kept attempts: one row each, the first attempt's explainers and question, then the later ones. */
function attemptRows(ph) {
  return list(ph && ph.attempts).filter(a => a && typeof a === "object").map(a => {
    const first = a.attempt === 1;
    const links = list(a.explainers).filter(x => x && x.href).map(x =>
      aLink(x.href, esc(x.name || "Explainer") + (first ? ", as first shown" : ", as shown at attempt " + esc(a.attempt)), "db-link"));
    if (a.request) links.push(aLink(a.request, first ? "The first question" : "The question at attempt " + esc(a.attempt), "db-link"));
    return '<div class="db-kv t-read db-attempts"><span class="dim">' + (first ? "First attempt" : "Attempt " + esc(a.attempt)) + '</span> ' + links.join(" · ") + '</div>';
  }).join("");
}

/* The closing checkpoint's kept attempts, which no phase carries: the same rows, in the band that ends the run or waits at it. */
function closingRows(d) {
  return attemptRows({ attempts: d.closing_attempts });
}

function band(kind, tone, label, meta, body) {
  return '<div class="band' + (tone ? " " + tone : "") + ' fs-lead db-band db-lead" data-band="' + kind + '">' +
    '<div class="fs-hd"><span class="over">' + label + '</span>' + (meta ? '<span class="t-meta fs-r">' + meta + '</span>' : "") + '</div>' + body + '</div>';
}

/* The answer a checkpoint was stopped with: the gate card's, else the last answer recorded among the phase's decisions (a run asked in the terminal has no gate card). */
function stopAnswer(ph) {
  if (ph.gate && ph.gate.answer) return ph.gate.answer;
  const answered = list(ph.decisions).filter(x => x && typeof x === "object" && typeof x.option === "string" && x.decision);
  return answered.length ? answered[answered.length - 1].decision : "";
}

/* The band the moment calls for, first match: stopped, done, a checkpoint waits, a phase runs, between phases, nothing started. */
function leadBand(d, now) {
  const t = d.task || {};
  const phases = phasesOf(d);
  const total = phases.length;
  const count = countText(phases, "phases");
  if (t.status === "stopped" || t.status === "failed") {
    const failed = phases.find(p => p.status === "failed");
    let body = "";
    if (failed) {
      body = '<div class="fs-hd"><span class="t-title">' + esc(failed.name || failed.id) + '</span><span class="pill crit fs-r">failed</span></div>' +
        (failed.headline ? '<p class="t-body">' + esc(failed.headline) + '</p>' : "");
    } else {
      const first = phases.findIndex(p => p.stopped === true);
      const at = first < 0 ? null : phases.slice(0, first).filter(p => p.status === "completed").pop();
      if (at) {
        body = '<div class="t-title">' + esc(at.name || at.id) + '</div>' +
          (stopAnswer(at) ? '<p class="t-body">Answered: <b>' + esc(stopAnswer(at)) + '</b></p>' : "");
      }
    }
    return band("stopped", "crit", "Stopped", count, body + closingRows(d) + resultsRow(d, "Written"));
  }
  if (t.status === "completed") {
    const ended = phases.map(p => stampOf(p.completed)).filter(at => at !== null);
    const begun = phases.map(p => stampOf(p.started)).filter(at => at !== null);
    const last = ended.length ? Math.max.apply(null, ended) : null;
    const meta = [count];
    if (last !== null) meta.push("finished " + esc(fmtWhen(new Date(last).toISOString())));
    if (last !== null && begun.length) meta.push("took " + esc(fmtSpan(last - Math.min.apply(null, begun))));
    const outcome = phases.filter(p => p.status === "completed" && p.headline).pop();
    return band("done", "ok", "Done", meta.join(" · "),
      (outcome ? '<div class="t-sect db-outcome">' + esc(outcome.headline) + '</div>' : "") +
      verificationLine(d.verification) +
      closingRows(d) +
      mainResult(d));
  }
  const waiting = d.waiting && typeof d.waiting === "object" ? d.waiting : null;
  if (waiting) {
    const first = list(waiting.read_first).find(entry => entry && entry.href);
    const plan = pageAt(d, "implementation-plan.html");
    const waitingPhase = phases.find(p => p.id === waiting.node);
    const named = first ? (pagesOf(d).find(p => p.href === first.href) || { name: fileName(first.path || first.href) }).name : null;
    return band("needs-you", "warn", "Needs you",
      esc(waiting.title || waiting.question) + " · waiting for " + elapsed(waiting.since, now) + " · " + count,
      '<div class="t-title db-question">' + esc(waiting.question) + '</div>' + phaseStrip(phases) +
      (first ? '<div class="db-kv t-read"><span class="dim">Read first</span> ' + pageLink(first.href, named) + '</div>' : "") +
      (plan && (!first || plan.href !== first.href) ? '<div class="db-kv t-read"><span class="dim">Plan</span> ' + pageLink(plan.href, plan.name) + '</div>' : "") +
      (waitingPhase ? attemptRows(waitingPhase) : closingRows(d)) +
      '<p class="t-read db-answer"><b>Answer in the terminal.</b></p>');
  }
  const running = phases.find(p => p.status === "in_progress");
  if (running) {
    return band("running", "", "Running", count,
      '<div class="fs-hd"><span class="t-title">' + esc(running.name || running.id) + '</span>' +
        (running.started ? '<span class="pill acc fs-r"><span class="dot run"></span>running for ' + elapsed(running.started, now) + '</span>' : "") + '</div>' +
      phaseStrip(phases) +
      (t.current_activity ? '<p class="t-body">Now: ' + esc(t.current_activity) + '</p>' : "") +
      waveParts(d, running) +
      resultsRow(d, "Written so far"));
  }
  if (phases.some(p => p.status !== "pending")) {
    const next = phases.find(p => !isEnded(p));
    return band("between", "", "Running", count, (next ? '<div class="t-title">' + esc(next.name || next.id) + '</div>' : "") + phaseStrip(phases) +
      resultsRow(d, "Written so far"));
  }
  return band("starting", "", "Starting", esc(t.type || "workflow"), phases.length ? '<div class="t-title">First phase: ' + esc(phases[0].name || phases[0].id) + '</div>' : "");
}

/* ===== the about strip ===== */

const STATUS_TONE = { in_progress: "acc", completed: "ok", failed: "crit", stopped: "crit", blocked: "warn" };
function updatedText(d, now) {
  const t = d.task || {};
  if (t.status === "completed" || t.status === "failed" || t.status === "stopped") return "updated " + (fmtWhen(d.generated) || "");
  return "updated " + fmtAgo(now - (lastChangeTs || now));
}
function aboutStrip(d, now) {
  const t = d.task || {};
  const status = t.status || "pending";
  return '<div class="db-about">' +
    (t.description ? '<details class="db-descfold"' + (descOpen ? " open" : "") + '><summary class="t-meta" title="open the whole description">Description</summary><p class="t-meta db-desc">' + esc(t.description) + '</p></details>' : "") +
    '<span class="t-meta">' + esc(t.type || "workflow") + '</span>' +
    '<span class="pill' + (STATUS_TONE[status] ? " " + STATUS_TONE[status] : "") + '">' + esc(String(status).replace(/_/g, " ")) + '</span>' +
    '<span class="t-meta db-updated" id="dbUpdated">' + esc(updatedText(d, now)) + '</span>' +
    (t.path ? '<code class="fs-path">' + esc(t.path) + '</code>' : "") +
  '</div>';
}

/* ===== the phases ===== */

function phaseTime(ph, now) {
  const st = stampOf(ph.started);
  const en = stampOf(ph.completed);
  if (ph.status === "completed" && st !== null && en !== null) return fmtDur(en - st);
  if (ph.status === "in_progress" && st !== null) return fmtDur(now - st);
  return null;
}

function isOpen(ph) {
  const id = String(ph.id || ph.name);
  if (openPhases.has(id)) return true;
  return ph.status === "in_progress" && !closedPhases.has(id);
}

/* A registered file's row in its phase. A page the data lists is a link only once it is written: a file is given its page's address before the page is drawn. */
function artifactRow(d, a) {
  const page = pagesOf(d).find(p => p.href === a.html || p.href.split("#")[0] === a.path);
  if (page && page.written) return '<div class="db-line t-body">' + pageLink(page.href, page.name) + (page.changing ? ' <span class="pill acc">changes as the work goes</span>' : "") + '</div>';
  if (page) return '<div class="db-line t-body dim">' + notWritten(page, runEnded(d)) + '</div>';
  if (a.html) return '<div class="db-line t-body">' + pageLink(a.html, a.label || fileName(a.path)) + '</div>';
  return '<div class="db-line t-body"><span class="fs-plain">' + esc(a.path) + '</span> <span class="t-meta">no page</span></div>';
}

function decisionLine(dx) {
  return '<div class="db-line t-body">' + esc(dx.decision || dx) +
    (dx.rationale ? ' <span class="dim">— ' + esc(dx.rationale) + '</span>' : "") +
    (dx.note ? ' <span class="dim">— ' + esc(dx.note) + '</span>' : "") +
    (dx.taken_back ? '' : sourceChip(dx) + triageMarks(dx)) + earlierNote(dx) + '</div>';
}

function phaseBody(d, ph) {
  const decs = list(ph.decisions);
  const risks = list(ph.risks);
  const fixes = list(ph.fixes);
  const arts = list(ph.artifacts);
  const absent = list(ph.absent);
  const notes = progressNotes(ph);
  const mock = pagesOf(d).filter(p => p.phase === ph.id && p.kind === "mockups" && p.written);
  const inMock = a => mock.some(p => a.path === mockupFolder(p.href) || String(a.path).indexOf(mockupFolder(p.href) + "/") === 0);
  return (ph.headline ? '<p class="t-body"><b>' + esc(ph.headline) + '</b></p>' : "") +
    (ph.summary && ph.status !== "skipped" ? '<p class="t-body">' + esc(ph.summary) + '</p>' : "") +
    (fixes.length ? '<div class="over">Fixed by the run</div>' + fixes.map(f => '<div class="db-line t-body">' + fixHtml(f) + '</div>').join("") : "") +
    (decs.length ? '<div class="over">Decisions</div>' + decs.map(decisionLine).join("") : "") +
    '<div class="over">Open questions and risks</div>' +
    (risks.length ? byTag(risks).map(r => '<div class="db-line t-body' + (r.tag === "resolved" ? " dim" : "") + '">' + riskHtml(r) + '</div>').join("") : '<div class="db-line t-body dim">None recorded in this phase.</div>') +
    (arts.length || absent.length || mock.length ? '<div class="over">Documents</div>' +
      arts.filter(a => !inMock(a)).map(a => artifactRow(d, a)).join("") +
      mock.map(p => '<div class="db-line t-body">' + pageLink(p.href, p.name) + '</div>').join("") +
      absent.map(x => '<div class="db-line t-body dim">' + esc(fileName(x.path || x.artifact)) + ' — not produced: ' + esc(x.reason) + '</div>').join("") : "") +
    (notes.length ? '<div class="over">Skipped and sent-back groups</div>' + notes.map(n => '<div class="db-line t-body"><b>' + esc(n.kind) + '</b> — ' + esc(n.text) + '</div>').join("") : "") +
    (ph.gate ? '<div class="db-line t-body">Checkpoint: ' + esc(ph.gate.question || "") + (ph.gate.answer ? ' → <b>' + esc(ph.gate.answer) + '</b>' : "") + '</div>' : "") +
    attemptRows(ph);
}

/* A skipped phase's line: "Skipped" or "Stopped" and its reason, or the reason alone when it already opens with that word. */
function skipLine(ph) {
  const word = ph.stopped === true ? "Stopped" : "Skipped";
  const reason = String(ph.skip_reason || "").trim();
  if (!reason) return word;
  return new RegExp("^" + word + "\\b", "i").test(reason) ? reason : word + ": " + reason;
}

function phaseRow(d, ph, now) {
  const id = String(ph.id || ph.name);
  const st = ph.status || "pending";
  const waitingHere = !!(d.waiting && typeof d.waiting === "object" && d.waiting.node === ph.id);
  const decsNow = list(ph.decisions).filter(x => !x.earlier).length;
  const risks = list(ph.risks).length;
  const openCount = openRisks(list(ph.risks).map(riskOf));
  const fixes = list(ph.fixes).length;
  const arts = list(ph.artifacts).length;
  const prog = progressLine(ph);
  const time = phaseTime(ph, now);
  const dot = waitingHere ? "warn" : ({ completed: "ok", in_progress: "run", failed: "crit", skipped: "skip" }[st] || "todo");
  const meta = waitingHere ? "A checkpoint: waits for your answer in the terminal."
    : st === "skipped" ? skipLine(ph)
    : (ph.headline || "");
  const hasBody = decsNow || list(ph.decisions).length || risks || fixes || arts || list(ph.absent).length || ph.gate || progressNotes(ph).length ||
    (ph.summary && st !== "skipped") || ph.headline || waitingHere || list(ph.attempts).length;
  const tags = st === "pending" && !waitingHere ? '<span class="db-tags">not started</span>' :
    '<span class="db-tags">' +
      (waitingHere ? '<span class="pill warn">waits for you</span>' : "") +
      (st === "in_progress" && !waitingHere ? '<span class="pill acc">running</span>' : "") +
      (st === "failed" ? '<span class="pill crit">failed</span>' : "") +
      (prog ? '<span class="pill ok">' + esc(prog) + '</span>' : "") +
      (ph.attempt > 1 ? '<span class="pill">attempt ' + esc(ph.attempt) + '</span>' : "") +
      (ph.delegation ? '<span class="pill">' + esc(ph.delegation) + '</span>' : "") +
      (fixes ? '<span class="pill ok">' + fixes + ' fixed</span>' : "") +
      (decsNow ? '<span class="pill acc">' + plural(decsNow, "decision") + '</span>' : "") +
      (openCount ? '<span class="pill warn">' + plural(openCount, "open risk") + '</span>' : "") +
      (arts ? '<span class="pill">' + plural(arts, "document") + '</span>' : "") +
      (time ? '<span class="db-time">' + esc(time) + '</span>' : "") +
    '</span>';
  const head = '<span class="dot ' + dot + '"></span><span class="db-pw"><b>' + esc(ph.name || ph.id) + '</b>' +
    (meta ? '<span class="t-meta">' + esc(meta) + '</span>' : "") + '</span>' + tags;
  const dim = st === "skipped" || (st === "pending" && !waitingHere) ? " dim" : "";
  if (!hasBody || (st === "skipped" && !(decsNow || risks || fixes || arts || ph.gate))) return '<div class="db-prow' + dim + '">' + head + '</div>';
  const open = isOpen(ph);
  return '<div class="db-prow' + dim + (open ? " open" : "") + '" role="button" tabindex="0" aria-expanded="' + open + '" data-id="' + esc(id) + '">' + head +
    '<span class="fs-chev' + (open ? " up" : "") + '"></span></div>' +
    '<div class="db-body"' + (open ? "" : " hidden") + '>' + phaseBody(d, ph) + '</div>';
}

function phasesCard(d, now) {
  const phases = phasesOf(d);
  if (!phases.length) return '<div class="card db-phases"><div class="fs-hd"><span class="over">Phases</span></div><div class="db-line t-body dim">No phases reported yet.</div></div>';
  return '<div class="card db-phases"><div class="fs-hd"><span class="over">Phases</span><span class="t-meta fs-r">' + esc(countText(phases)) + '</span>' +
    '<span class="db-tools"><button type="button" class="ctl plain" data-act="expand">Expand all</button><button type="button" class="ctl plain" data-act="collapse">Collapse all</button></span></div>' +
    '<div class="db-rows">' + phaseRows(d, phases, now) + '</div></div>';
}

/* The phase rows. On a finished run each stretch of two or more skipped phases is one quiet row where the stretch stood; a run still going, a stopped phase and a lone skip keep their own rows. */
function phaseRows(d, phases, now) {
  if ((d.task || {}).status !== "completed") return phases.map(ph => phaseRow(d, ph, now)).join("");
  const skipped = ph => ph.status === "skipped" && ph.stopped !== true;
  let html = "";
  for (let i = 0; i < phases.length;) {
    let end = i;
    while (end < phases.length && skipped(phases[end])) end++;
    if (end - i >= 2) { html += skipFold(d, phases.slice(i, end), now); i = end; }
    else { html += phaseRow(d, phases[i], now); i++; }
  }
  return html;
}

/* A stretch of skipped phases as one row, "N phases skipped" over their names, that opens to their own rows. */
function skipFold(d, stretch, now) {
  const id = String(stretch[0].id || stretch[0].name);
  const open = openSkips.has(id);
  return '<details class="db-skips" data-skip="' + esc(id) + '"' + (open ? " open" : "") + '>' +
    '<summary class="db-prow dim"><span class="dot skip"></span><span class="db-pw"><b>' + esc(plural(stretch.length, "phase") + " skipped") + '</b>' +
      '<span class="t-meta">' + esc(stretch.map(ph => ph.name || ph.id).join(" · ")) + '</span></span>' +
      '<span class="db-tags" aria-hidden="true">' + (open ? "hide" : "show") + '</span><span class="fs-chev' + (open ? " up" : "") + '"></span></summary>' +
    '<div class="db-skiprows">' + stretch.map(ph => phaseRow(d, ph, now)).join("") + '</div></details>';
}

/* A fold of skipped phases opened or closed: kept for the next read, its chevron and word turned with it. */
function toggleSkips(fold) {
  const id = fold.getAttribute("data-skip");
  if (fold.open) openSkips.add(id); else openSkips.delete(id);
  const chev = fold.querySelector(".fs-chev");
  if (chev) chev.classList.toggle("up", fold.open);
  const word = fold.querySelector(".db-tags");
  if (word) word.textContent = fold.open ? "hide" : "show";
}

/* ===== the documents ===== */

/* The written documents, in run order, as {href, name, end, kind, phase, main, changing}: each written page the data lists but the dashboard, and each registered file with a page of its own the data does not list. `main` marks the run's main result, which the data names and the page never guesses. */
function writtenDocs(d) {
  const phases = phasesOf(d);
  const order = id => { const at = phases.findIndex(ph => ph.id === id); return at < 0 ? phases.length : at; };
  const out = [];
  for (const p of pagesOf(d)) {
    if (p.kind === "dashboard" || !p.written) continue;
    const end = p.kind === "explainer" ? "Explainer" : p.kind === "mockups" ? "Mockups" : phaseName(d, p.phase);
    out.push({ href: p.href, name: p.name, end, kind: p.kind, phase: p.phase ? phaseName(d, p.phase) : "", main: p.main === true, changing: !!p.changing, at: order(p.phase) });
  }
  const seen = new Set();
  for (const ph of phases) {
    for (const a of list(ph.artifacts)) {
      if (!a || !a.path || !a.html || seen.has(a.path) || coveredBy(d, ph, a)) continue;
      seen.add(a.path);
      out.push({ href: a.html, name: a.label || fileName(a.path), end: ph.name || ph.id, kind: "document", phase: ph.name || ph.id, main: false, changing: false, at: order(ph.id) });
    }
  }
  return out.map((x, i) => ({ x, i })).sort((a, b) => (a.x.at - b.x.at) || (a.i - b.i)).map(item => item.x);
}

/* The quiet rows, as {html, kind}: each page the data lists that is not written, each sanctioned absence, each registered file with no page. */
function quietRows(d) {
  const ended = runEnded(d);
  const phases = phasesOf(d);
  const rows = [];
  for (const p of pagesOf(d)) {
    if (p.kind !== "dashboard" && !p.written) rows.push({ kind: "unwritten", html: '<div class="db-drow dim">' + notWritten(p, ended) + '</div>' });
  }
  for (const ph of phases) {
    for (const x of list(ph.absent)) rows.push({ kind: "absent", html: '<div class="db-drow dim">' + esc(fileName(x.path || x.artifact)) + ' — not produced: ' + esc(x.reason) + '</div>' });
  }
  const seen = new Set();
  for (const ph of phases) {
    for (const a of list(ph.artifacts)) {
      if (!a || !a.path || a.html || seen.has(a.path) || coveredBy(d, ph, a)) continue;
      seen.add(a.path);
      rows.push({ kind: "plain", html: '<div class="db-drow"><span class="fs-plain">' + esc(a.path) + '</span><span class="end">no page</span></div>' });
    }
  }
  return rows;
}

/* A written document as a row that is one target: its name, the main result's mark on a finished run, its phase. */
function writtenRow(x, marked) {
  return '<a class="db-drow" href="' + esc(x.href) + '" target="_blank" rel="noopener"><span class="db-dn">' + esc(x.name) + ' <span class="fs-nt">↗</span></span>' +
    (x.main && marked ? '<span class="pill acc">main result</span>' : "") +
    '<span class="end">' + esc(x.end) + (x.changing ? " · changes as the work goes" : "") + '</span></a>';
}

/* The "Documents" card's rows: the written documents, the main result first on a finished run and the rest in run order, then the quiet ones. */
function documentRows(d) {
  const docs = writtenDocs(d);
  const first = showsMain(d) ? docs.filter(x => x.main).concat(docs.filter(x => !x.main)) : docs;
  return first.map(x => writtenRow(x, showsMain(d))).concat(quietRows(d).map(r => r.html));
}

/* How many documents are not written, not produced or without a page. */
function quietLabel(d, rows) {
  const count = kind => rows.filter(r => r.kind === kind).length;
  const parts = [];
  if (count("unwritten")) parts.push(count("unwritten") + (runEnded(d) ? " not written" : " not written yet"));
  if (count("absent")) parts.push(count("absent") + " not produced");
  if (count("plain")) parts.push(count("plain") + " without a page");
  return parts.join(" · ");
}

/* The documents, folded below the phases behind one line of counts: the band already leads to the written ones, so the card is the full list for whoever opens it. It stays open across reads once a reader opened it. */
function documentsCard(d) {
  const docs = writtenDocs(d);
  const quiet = quietRows(d);
  if (!docs.length && !quiet.length) return "";
  const counts = [docs.length + " written"].concat(quiet.length ? [quietLabel(d, quiet)] : []).join(" · ");
  return '<details class="card db-docs db-docfold" id="documents"' + (docsOpen ? " open" : "") + '>' +
    '<summary class="fs-hd"><span class="caret" aria-hidden="true">▸</span><span class="over">Documents</span><span class="t-meta fs-r">' + esc(counts) + '</span></summary>' +
    (docs.length ? "" : '<div class="db-line t-body dim">No document is written yet.</div>') +
    documentRows(d).join("") + '</details>';
}

/* A running or stopped run's row of documents to open, newest first, at most four, the rest counted with a link that opens the documents card. */
function resultsRow(d, label) {
  const docs = writtenDocs(d).reverse();
  if (!docs.length) return "";
  const shown = docs.slice(0, 4);
  const more = docs.length - shown.length;
  return '<div class="db-results"><span class="over">' + esc(label) + '</span>' +
    shown.map(x => aLink(x.href, esc(x.name) + ' <span class="fs-nt">↗</span>', "ctl")).join("") +
    (more > 0 ? '<a class="t-meta db-more" href="#documents">' + esc(more + " more below") + '</a>' : "") + '</div>';
}

/* What a main result is, in one line: its kind and the phase that wrote it. */
const KIND_WORDS = { document: "Document", explainer: "Explainer · the whole run told on one page", mockups: "Mockups" };
function kindLine(x) {
  return (KIND_WORDS[x.kind] || KIND_WORDS.document) + (x.phase ? " · from " + x.phase : "");
}

/* A quiet row of documents: a label, then plain links, newest first. */
function quietLinks(docs, label) {
  if (!docs.length) return "";
  return '<div class="db-links"><span class="over">' + esc(label) + '</span>' +
    docs.map(x => aLink(x.href, esc(x.name) + ' <span class="fs-nt">↗</span>') + (x.changing ? ' <span class="t-meta">changes as the work goes</span>' : "")).join('<span class="db-qsep" aria-hidden="true">·</span>') + '</div>';
}

/* A finished run's documents in its band: the main result's name as the one primary button with what it is beside it, then the other written documents as a quiet row. A workflow that names no main result gets the quiet row alone. */
function mainResult(d) {
  const docs = writtenDocs(d).reverse();
  const main = showsMain(d) ? docs.find(x => x.main) || null : null;
  const rest = docs.filter(x => x !== main);
  if (!main) return quietLinks(rest, "Written");
  return '<div class="db-main"><span class="over">Main result</span>' +
      aLink(main.href, esc(main.name) + ' <span class="fs-nt">↗</span>', "ctl primary") +
      '<span class="t-meta db-main-kind">' + esc(kindLine(main)) + '</span></div>' +
    quietLinks(rest, "Also written");
}

/* ===== the right column ===== */

/* Whether the cycle's full test suite ran: verification.suite_run, null when the run never recorded it. */
const SUITE_RUN_TEXT = {
  passed: "Test suite: ran and passed",
  failed: "Test suite: ran, with failures",
  skipped: "Test suite: not run again; it passed during implementation",
  not_run: "Test suite: not run"
};
function suiteRunText(v) {
  /* A run the project's rule scoped: the full suite is owed to its CI, never shown as passed. */
  if (v.suite_run === "scoped_by_rule") {
    return "Test suite: not run locally by the project's rule" + (v.suite_rule ? " (" + v.suite_rule + ")" : "") +
      "; the full suite is owed to the project's CI on the pushed head";
  }
  /* A project with nothing to run tests with: said as that, never as passed; without its reason, not run. */
  if (v.suite_run === "no_test_command") {
    const s = v.suite_search;
    return s && s.reason && s.looked_in ? "Test suite: no tests to run in this project (" + s.reason + "; looked in " + s.looked_in + ")" : SUITE_RUN_TEXT.not_run;
  }
  return SUITE_RUN_TEXT[v.suite_run] || "Test suite: whether it ran is not recorded";
}
const VERDICT_TONE = { passed: "ok", passed_with_issues: "warn", failed: "crit" };
function hasVerification(v) { return !!(v && (v.status || v.suite_run || list(v.issues).length || list(v.requirements).length)); }
function severityCounts(v) {
  const sev = {};
  for (const i of list(v.issues)) { const s = i.severity || "info"; sev[s] = (sev[s] || 0) + 1; }
  return Object.keys(sev).map(s => sev[s] + " " + s);
}
/* The band's verification line: the verdict, the suite line, the issue counts, and the fixes or "nothing to fix". */
function verificationLine(v) {
  if (!hasVerification(v)) return "";
  const fixes = list(v.fixes).length;
  const parts = [suiteRunText(v)].concat(severityCounts(v), [fixes ? plural(fixes, "fix", "fixes") + " applied" : "nothing to fix"]);
  return '<div class="db-kv"><b>Verification</b>' + (v.status ? '<span class="pill ' + (VERDICT_TONE[v.status] || "") + '">' + esc(String(v.status).replace(/_/g, " ")) + '</span>' : "") +
    '<span class="t-meta">' + esc(parts.join(" · ")) + '</span></div>';
}

/* What a second check says of the run it checked: its lines, then each open point of that run with its answer. */
function secondCheckPart(d) {
  const second = d.verification.second_check;
  if (!second) return "";
  const words = { gone: "gone", still_there: "still there", could_not_tell: "could not tell" };
  const why = p => {
    const e = p.evidence || {};
    const by = e.ran ? "ran " + e.ran : e.read ? "read " + e.read : "";
    return [[by, e.shows].filter(Boolean).join(": "), p.reason].filter(Boolean).join("; ");
  };
  return list(second.lines).map(l => '<div class="db-line t-body">' + esc(l) + '</div>').join("") +
    (list(second.points).length ? '<div class="over">Open points of the first run</div>' + second.points.map(p =>
      '<div class="db-line t-body">' + esc((words[p.found] || "could not tell") + ": " + p.risk) +
      (why(p) ? '<div class="t-meta">' + esc(why(p)) + '</div>' : "") + '</div>').join("") : "") +
    (list(second.not_read_files).length ? '<div class="over">Changed files that were not read</div><div class="db-line t-meta">' +
      esc(second.not_read_files.join(", ") + (second.not_read > second.not_read_files.length ? " (+" + (second.not_read - second.not_read_files.length) + " more)" : "")) + '</div>' : "");
}

/* What came of each requirement: the ones not met first, with what leaves them open, then the ones
   recorded open with no reason, which nothing confirmed, and the met ones under a fold. */
function requirementsPart(d) {
  const all = list(d.verification.requirements);
  if (!all.length) return "";
  const has = x => x !== undefined && x !== null && x !== "";
  const met = all.filter(r => r.result === "met");
  const open = all.filter(r => r.result !== "met");
  const unmet = open.filter(r => has(r.finding) || has(r.step));
  const unsure = open.filter(r => !has(r.finding) && !has(r.step));
  const issues = list(d.verification.issues);
  const reasons = r => {
    const issue = has(r.finding) ? issues.find(i => String(i.id) === String(r.finding)) : null;
    return [
      has(r.finding) ? "issue " + r.finding + (issue && issue.description ? ": " + issue.description : "") : "",
      has(r.step) ? "found by " + phaseName(d, r.step) : ""
    ];
  };
  /* A line of the task itself has an id the run made up, so it is named by what it is; a story, by its name. */
  const story = id => {
    const words = String(id).replace(/^user-story-/, "").replace(/-+/g, " ");
    return /^\d+$/.test(words) ? "Story " + words : words.charAt(0).toUpperCase() + words.slice(1);
  };
  const nameOf = id => /^done-when-\d+$/.test(id) ? "Done when" : /^user-story-[a-z0-9]/.test(id) ? story(id) : id;
  const where = r => [nameOf(r.id), r.group];
  const line = (r, tone, word, why) => '<div class="db-line t-body">' + (word ? '<span class="pill ' + tone + '">' + word + '</span> ' : "") + esc(r.text || nameOf(r.id)) +
    '<div class="t-meta">' + esc(where(r).concat(why).filter(Boolean).join(" · ")) + '</div></div>';
  const counts = [[unmet, "not met"], [unsure, "not confirmed"], [met, "met"]].filter(c => c[0].length).map(c => c[0].length + " " + c[1]);
  return '<div class="over">Requirements</div><div class="db-line t-meta">' + esc(counts.join(" · ")) + '</div>' +
    unmet.map(r => line(r, "crit", "not met", reasons(r))).join("") +
    unsure.map(r => line(r, "warn", "not confirmed", ["no reason recorded"])).join("") +
    (met.length ? fold(met.length + " met", "", met.map(r => line(r, "", "", [])).join("")) : "");
}

function verificationCard(d) {
  const v = d.verification;
  if (!hasVerification(v)) return "";
  const issues = list(v.issues);
  const fixedSet = new Set(list(v.fixes).map(f => typeof f === "string" ? f : (f.finding || f.issue || f.description || "")));
  const isFixed = i => i.fixed === true || i.severity === "resolved" || fixedSet.has(i.description);
  const sevOrder = { critical: 0, high: 0, warning: 1, medium: 1, info: 2, low: 2 };
  const sorted = issues.slice().sort((a, b) =>
    (isFixed(a) - isFixed(b)) || ((sevOrder[a.severity] ?? 3) - (sevOrder[b.severity] ?? 3)));  // open first
  const counts = severityCounts(v);
  return '<div class="card db-verify"><div class="fs-hd"><span class="over">Verification</span>' + (counts.length ? '<span class="t-meta fs-r">' + esc(counts.join(" · ")) + '</span>' : "") + '</div>' +
    (v.status ? '<div class="db-kv db-line"><span class="pill ' + (VERDICT_TONE[v.status] || "") + '">' + esc(String(v.status).replace(/_/g, " ")) + '</span>' +
      (v.reverify_count ? '<span class="t-meta">(' + plural(v.reverify_count, "re-run") + ')</span>' : "") + '</div>' : "") +
    '<div class="db-line t-meta">' + esc(suiteRunText(v)) + '</div>' +
    secondCheckPart(d) + requirementsPart(d) + (list(v.requirements).length || v.second_check ? '<div class="over">Issues</div>' : "") +
    (sorted.length ? sorted.map(i =>
      '<div class="db-line t-body issue' + (isFixed(i) ? ' fixed' : '') + '"><span class="sev ' + esc(i.severity || "info") + '">' + esc(i.severity || "info") + '</span>' +
      esc(i.description || "") +
      (isFixed(i) && i.severity !== "resolved" ? ' <span class="fixedtag">✓ fixed</span>' : "") +
      (i.category ? '<div class="t-meta">' + esc(i.category) + (i.fixable != null ? (i.fixable ? " · auto-fixable" : " · manual") : "") + '</div>' : "") +
      '</div>').join("") : '<div class="db-line t-body dim">No issues reported.</div>') +
    (list(v.fixes).length ? '<div class="over">Fixes applied</div>' + v.fixes.map(f => '<div class="db-line t-body">' + fixHtml(f) + '</div>').join("") : "") +
  '</div>';
}

const SHOWN = 5;

function fold(label, end, body, cls) {
  return '<details class="db-fold' + (cls ? " " + cls : "") + '"><summary class="fold"><span class="caret">▸</span><span class="doc-w">' + label + '</span>' +
    (end ? '<span class="end">' + end + '</span>' : "") + '</summary><div class="foldbody">' + body + '</div></details>';
}

/* Items grouped under their phase's name, in the order given. */
function byPhase(items, line) {
  let html = "", at = null;
  for (const item of items) {
    if (item.ph !== at) { at = item.ph; html += '<div class="db-grp">' + esc(at.name || at.id) + '</div>'; }
    html += line(item.x);
  }
  return html;
}

function decisionsCard(d) {
  const phases = phasesOf(d);
  const all = [];
  for (const ph of phases) for (const x of list(ph.decisions)) all.push({ ph, x });
  if (!all.length && !phases.some(isEnded)) return "";
  const counted = all.filter(item => !item.x.earlier);
  const byYou = counted.filter(item => item.x.by === "operator").length;
  let body;
  if (!all.length) body = '<div class="db-line t-body dim">No decisions recorded yet.</div>';
  else if (d.task && d.task.status === "completed") {
    body = '<div class="db-folds">' + phases.filter(ph => list(ph.decisions).length).map(ph => {
      const decs = list(ph.decisions);
      const who = [];
      for (const x of decs) { const w = x.taken_back ? '' : SOURCE_LABEL[x.by]; if (w && who.indexOf(w.toLowerCase()) < 0) who.push(w.toLowerCase()); }
      return fold(esc(ph.name || ph.id), esc(decs.filter(x => !x.earlier).length + (who.length ? " · " + who.join(", ") : "")), decs.map(decisionLine).join(""));
    }).join("") + '</div>';
  } else {
    const rest = all.slice(SHOWN);
    body = byPhase(all.slice(0, SHOWN), decisionLine) + (rest.length ? fold(esc(rest.length + " more, by phase"), "", byPhase(rest, decisionLine), "db-more") : "");
  }
  return '<div class="card db-dec"><div class="fs-hd"><span class="over">Decisions</span>' +
    (counted.length ? '<span class="t-meta fs-r">' + counted.length + ' — ' + byYou + ' by you</span>' : "") + '</div>' + body + '</div>';
}

/* How many of the risks are open, in a checkpoint's words: a choice is asked on its own there, and counted apart. */
function openRisks(risks) { return risks.filter(r => !["later", "tradeoff", "followup", "resolved"].includes(r.tag) && !r.choice).length; }
/* What is open, then what is only noted, each kind by its own name: a trade-off or a follow-up is not an open question. */
const NOTED = [["tradeoff", "trade-off", "trade-offs"], ["followup", "follow-up", "follow-ups"], ["later", "for later", "for later"]];
function riskCounts(risks) {
  const accepted = risks.filter(r => r.accepted).length;
  const left = tag => risks.filter(r => r.tag === tag && !r.accepted).length;
  const noted = NOTED.map(([tag, one, more]) => [left(tag), one, more]).filter(([n]) => n);
  const choices = risks.filter(r => r.choice).length;
  const open = openRisks(risks);
  return [open ? plural(open, "open risk") : "no open risks", ...(choices ? [plural(choices, "open choice")] : []), ...noted.map(([n, one, more]) => n + " " + (n === 1 ? one : more)), left("resolved") + " resolved", ...(accepted ? [accepted + " accepted"] : [])].join(" · ");
}

function risksCard(d) {
  const phases = phasesOf(d);
  const all = [];
  for (const ph of phases) for (const r of list(ph.risks)) all.push({ ph, x: riskOf(r), order: all.length });
  if (!all.length) return "";
  const ranked = all.slice().sort((a, b) => riskRank(a.x, b.x) || (a.order - b.order));
  const shown = ranked.slice(0, SHOWN).sort((a, b) => a.order - b.order);
  const rest = ranked.slice(SHOWN);
  const line = r => '<div class="db-line t-body' + (r.tag === "resolved" ? " dim" : "") + '">' + riskHtml(r) + '</div>';
  return '<div class="card db-risks"><div class="fs-hd"><span class="over">Open questions and risks</span><span class="t-meta fs-r">' +
    riskCounts(all.map(item => item.x)) + '</span></div>' +
    byPhase(shown, line) + (rest.length ? fold(esc(rest.length + " more, stop and open first"), "", byPhase(rest, line), "db-more") : "") + '</div>';
}

function characteristicsCard(c) {
  if (!c || typeof c !== "object" || !Object.keys(c).length) return "";
  const entries = Object.entries(c).sort(([, a], [, b]) => (b === true) - (a === true));  // detected first
  return '<div class="card db-traits"><div class="fs-hd"><span class="over">Task characteristics</span></div>' +
    entries.map(([k, v]) => '<div class="db-drow">' + esc(k.replace(/_/g, " ")) + '<span class="end">' + esc(v === true ? "yes" : v === false ? "no" : v) + '</span></div>').join("") + '</div>';
}

function allFiles(d) {
  const all = [];
  for (const ph of phasesOf(d)) for (const a of list(ph.artifacts)) if (a && a.path) all.push({ a, ph });
  if (!all.length) return "";
  return '<div class="db-files">' + fold("All files", String(all.length), all.map(({ a, ph }) =>
    '<div class="db-drow">' + aLink(a.html || a.path, esc(a.path)) + '<span class="end">' + esc(ph.name || ph.id) + '</span></div>').join(""), "card flat") + '</div>';
}

/* ===== the page ===== */

function pageHtml(d, now) {
  const t = d.task || {};
  return '<h1 class="db-sr">' + esc(t.title || "Untitled task") + '</h1>' +
    aboutStrip(d, now) +
    leadBand(d, now) +
    '<div class="cols2 db-cols">' +
      '<div class="stack">' + phasesCard(d, now) + documentsCard(d) + '</div>' +
      '<div class="stack">' + verificationCard(d) + decisionsCard(d) + risksCard(d) + characteristicsCard(d.characteristics) + '</div>' +
    '</div>' +
    allFiles(d) +
    '<div class="db-foot t-meta">Workflow dashboard · data: <code>dashboard-data.js</code> · read again every 5 s</div>';
}

function toggleRow(row, open) {
  const id = row.getAttribute("data-id");
  const body = row.nextElementSibling;
  row.classList.toggle("open", open);
  row.setAttribute("aria-expanded", String(open));
  const chev = row.querySelector(".fs-chev");
  if (chev) chev.classList.toggle("up", open);
  if (body) body.hidden = !open;
  if (open) { openPhases.add(id); closedPhases.delete(id); } else { openPhases.delete(id); closedPhases.add(id); }
}

function draw(d) {
  const app = document.getElementById("app");
  if (!d || !d.task) return;
  lastData = d;
  app.innerHTML = pageHtml(d, Date.now());
  app.querySelectorAll('.db-prow[role="button"]').forEach(row => {
    row.addEventListener("click", () => toggleRow(row, row.getAttribute("aria-expanded") !== "true"));
    row.addEventListener("keydown", e => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      toggleRow(row, row.getAttribute("aria-expanded") !== "true");
    });
  });
  app.querySelectorAll("[data-act]").forEach(button => button.addEventListener("click", () => {
    const open = button.getAttribute("data-act") === "expand";
    app.querySelectorAll("details.db-skips").forEach(fold => { fold.open = open; });
    app.querySelectorAll('.db-prow[role="button"]').forEach(row => toggleRow(row, open));
  }));
  app.querySelectorAll("details.db-skips").forEach(fold => fold.addEventListener("toggle", () => toggleSkips(fold)));
  const desc = app.querySelector(".db-descfold");
  if (desc) desc.addEventListener("toggle", () => { descOpen = desc.open; });
  const docs = app.querySelector(".db-docfold");
  if (docs) {
    docs.addEventListener("toggle", () => { docsOpen = docs.open; });
    // a band's "more below" leads into the card, so it opens it on the way
    app.querySelectorAll("a.db-more").forEach(link => link.addEventListener("click", () => { docs.open = true; docsOpen = true; }));
  }
}

/* The elapsed times and the "updated" line kept current between reads. */
function tick() {
  const now = Date.now();
  document.querySelectorAll(".db-elapsed[data-since]").forEach(el => {
    const at = stampOf(el.getAttribute("data-since"));
    if (at !== null) el.textContent = fmtSpan(now - at);
  });
  const updated = document.getElementById("dbUpdated");
  if (updated && lastData) {
    updated.textContent = updatedText(lastData, now);
    // stale when the data file itself stops being read, not when the data is merely unchanged
    updated.classList.toggle("db-stale", now - lastReadTs > 60 * 1000);
  }
}

/* ===== reading the data, by a script element ===== */

function readData() {
  const s = document.createElement("script");
  s.src = "dashboard-data.js?t=" + Date.now();
  s.onload = () => {
    const d = window.MAISTER_DATA;
    if (d) {
      lastReadTs = Date.now();
      const snap = JSON.stringify(d);
      if (snap !== lastSnapshot) {
        lastSnapshot = snap;
        lastChangeTs = Date.now();
        // with the page, never on a read that changed nothing: a bar drawn again takes the row a reader is on out from under them
        MAISTER_FAMILY.bar({ data: d, name: "Dashboard", page: "dashboard.html", home: null });
        draw(d);
      }
    }
    s.remove();
  };
  s.onerror = () => s.remove();   // data file not written yet: keep waiting
  document.body.appendChild(s);
}

function start() {
  readData();
  setInterval(readData, 5000);
  setInterval(tick, 1000);
}

if (typeof document !== "undefined" && document.getElementById && document.getElementById("app")) start();
