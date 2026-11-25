// Райан · site.js — работает без библиотек и без интернета.
// 1) Фото-заглушки: пока файла нет, видна заглушка .v-ph; появился файл — фото встаёт поверх.
// 2) Появление блоков .reveal при прокрутке (запасной вариант, если motion.js не запустился).
// 3) Полоса прогресса прокрутки в шапке.
// 4) Меню для телефона (бургер).
// 5) Вкладки меню: фильтр блюд и «таблетка» под активной вкладкой.
(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
  var R = (window.RAYAN = window.RAYAN || {});

  /* ---------- 1. Фото ---------- */
  doc.querySelectorAll('.s-photo').forEach(function (box) {
    var img = box.querySelector('img');
    if (!img) return;
    function ok() { box.classList.add('is-loaded'); box.classList.remove('is-missing'); }
    function bad() { box.classList.add('is-missing'); box.classList.remove('is-loaded'); }
    img.addEventListener('load', ok);
    img.addEventListener('error', bad);
    if (img.complete) { img.naturalWidth > 0 ? ok() : bad(); }
  });

  /* ---------- 2. Появление .reveal ---------- */
  var items = doc.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window)) {
    items.forEach(function (el) { el.classList.add('is-in'); });
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
      });
    }, { threshold: 0.12 });
    items.forEach(function (el, i) {
      el.style.transitionDelay = (i % 4) * 80 + 'ms';
      io.observe(el);
    });
  }

  /* ---------- 3. Прогресс прокрутки ---------- */
  var bar = doc.querySelector('[data-progress]');
  if (bar) {
    var ticking = false;
    var paint = function () {
      var max = root.scrollHeight - window.innerHeight;
      bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, window.scrollY / max) : 0) + ')';
      ticking = false;
    };
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(paint); }
    }, { passive: true });
    paint();
  }

  /* ---------- 4. Меню для телефона ---------- */
  var burger = doc.querySelector('[data-burger]');
  var mnav = doc.querySelector('[data-mnav]');
  if (burger && mnav) {
    var setOpen = function (open) {
      mnav.classList.toggle('is-open', open);
      mnav.setAttribute('aria-hidden', open ? 'false' : 'true');
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
      root.classList.toggle('menu-open', open);
      doc.dispatchEvent(new CustomEvent('mnav:toggle', { detail: { open: open } }));
      if (open) {
        var first = mnav.querySelector('a');
        if (first) setTimeout(function () { first.focus(); }, 250);
      } else {
        burger.focus({ preventScroll: true });
      }
    };
    burger.addEventListener('click', function () { setOpen(!mnav.classList.contains('is-open')); });
    mnav.querySelector('[data-mnav-close]').addEventListener('click', function () { setOpen(false); });
    mnav.querySelectorAll('a[href^="#"]').forEach(function (a) {
      a.addEventListener('click', function () { setOpen(false); });
    });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && mnav.classList.contains('is-open')) setOpen(false);
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 900 && mnav.classList.contains('is-open')) setOpen(false);
    });
  }

  /* ---------- 5. Вкладки меню ---------- */
  var tabs = doc.querySelector('[data-tabs]');
  if (tabs) {
    var buttons = Array.prototype.slice.call(tabs.querySelectorAll('[data-filter]'));
    var pill = tabs.querySelector('[data-tabs-pill]');
    var cards = Array.prototype.slice.call(doc.querySelectorAll('[data-menu-card]'));
    var current = 'all';

    var movePill = function (btn) {
      if (!pill || !btn) return;
      pill.style.width = btn.offsetWidth + 'px';
      pill.style.transform = 'translateX(' + btn.offsetLeft + 'px)';
    };

    // Показать карточки выбранного раздела (без анимации — её добавляет motion.js)
    R.applyFilter = function (cat) {
      cards.forEach(function (c) {
        var show = cat === 'all' || c.getAttribute('data-cat') === cat;
        c.hidden = !show;
        if (show) {
          var t = c.querySelector('.reveal');
          if (t) t.classList.add('is-in');
        }
      });
    };
    R.cardsFor = function (cat) {
      return cards.filter(function (c) { return cat === 'all' || c.getAttribute('data-cat') === cat; });
    };

    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cat = btn.getAttribute('data-filter');
        if (cat === current) return;
        var from = current;
        current = cat;
        buttons.forEach(function (b) { b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
        movePill(btn);
        // motion.js может перехватить событие и показать смену красиво
        var ev = new CustomEvent('menu:filter', { detail: { from: from, to: cat }, cancelable: true });
        if (doc.dispatchEvent(ev)) R.applyFilter(cat);
      });
    });

    var active = function () { return tabs.querySelector('[aria-pressed="true"]'); };
    movePill(active());
    window.addEventListener('resize', function () { movePill(active()); });
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(function () { movePill(active()); });
    tabs.classList.add('is-ready');
  }
})();
