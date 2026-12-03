/*
 * The family's script. It defines one global, MAISTER_FAMILY, and starts by itself only on a page
 * whose <body> carries data-fam-name, which a drawn document page does. A page is complete with no
 * script: this only draws the bar (the run's title and the light and dark switch), adds the dark
 * side when the system is set to dark, marks the contents entry of the section being read and shows
 * that entry's third-level headings alone, rewrites each <time> to the reader's local time and opens
 * every fold for printing. On the implementation plan's page it also hides the "Progress as
 * recorded" line and reloads the page once the run's progress has moved, reading the run's data by a
 * script element, the way the dashboard reads it. Anywhere else it starts nothing until its caller
 * calls MAISTER_FAMILY.bar(options). It fetches nothing, keeps nothing and makes no network call.
 */
var MAISTER_FAMILY = (function () {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** The dark side when the system is set to dark; the page is light otherwise, and nothing is stored. */
  function setSide(root) {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) root.classList.add('dark');
  }

  /** The bar drawn so far, and whether the first call has set the side. */
  var drawn = { bar: null, sided: false };

  function part(doc, tag, cls, text) {
    var el = doc.createElement(tag);
    el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  /**
   * The bar at the top of the page: the run's title as plain text and the light and dark switch.
   * `options` are `data` (the run's data, or null), `name` (the page's name), `title` (the run's
   * title, else the data's), `page` and `home` (the page's address and the dashboard's, from the
   * run directory) and `theme` (false draws no switch). Called again it draws the bar again in
   * place. The first call sets the dark side by the system's setting; the switch changes the page
   * while it is open and stores nothing. Inside another page's frame the bar holds the pages control
   * only, which is not drawn yet, so nothing is drawn there.
   */
  function bar(options) {
    var opts = options || {};
    var doc = document;
    var root = doc.body;
    if (!drawn.sided) {
      drawn.sided = true;
      setSide(root);
    }
    if (window.self !== window.top) return null;
    var data = opts.data || null;
    var title = opts.title || (data && data.task && data.task.title) || opts.name || '';
    var el = drawn.bar;
    if (!el) {
      el = part(doc, 'div', 'fam-bar');
      root.insertBefore(el, root.firstChild);
      drawn.bar = el;
    }
    el.textContent = '';
    el.appendChild(part(doc, 'span', 'fam-run', title));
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

  function start() {
    var doc = document;
    var body = doc.body;
    bar({
      data: null,
      name: body.getAttribute('data-fam-name'),
      title: body.getAttribute('data-fam-title'),
      page: body.getAttribute('data-fam-page'),
      home: null,
    });
    localTimes(doc);
    markContents(doc);
    foldsForPrint(doc);
    followProgress(doc);
  }

  if (typeof document !== 'undefined' && document.body && document.body.hasAttribute('data-fam-name')) start();

  return { start: start, bar: bar, progressOf: progressOf };
})();
