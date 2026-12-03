/*
 * The family's script. It defines one global, MAISTER_FAMILY, and starts by itself only on a page
 * whose <body> carries data-fam-name, which a drawn document page does. A page is complete with no
 * script: this only adds the dark side when the system is set to dark, marks the contents entry of
 * the section being read and shows that entry's third-level headings alone, rewrites each <time>
 * to the reader's local time and opens every fold for printing. It reads no file, keeps nothing and
 * makes no network call.
 */
var MAISTER_FAMILY = (function () {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** The dark side when the system is set to dark; the page is light otherwise, and nothing is stored. */
  function setSide(root) {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) root.classList.add('dark');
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

  function start() {
    var doc = document;
    setSide(doc.body);
    localTimes(doc);
    markContents(doc);
    foldsForPrint(doc);
  }

  if (typeof document !== 'undefined' && document.body && document.body.hasAttribute('data-fam-name')) start();

  return { start: start };
})();
