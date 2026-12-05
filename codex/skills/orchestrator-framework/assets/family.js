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
