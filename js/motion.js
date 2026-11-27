/* Райан · motion.js — анимации по мотивам референса kstati-coffee:
   прелоадер, плавная прокрутка Lenis, GSAP + ScrollTrigger: появление первого экрана,
   пар над тарелкой, параллакс за курсором и при прокрутке, бегущая строка от скорости
   прокрутки, каскад и наклон карточек меню, маски на фото, магнитные кнопки,
   шапка прячется при прокрутке вниз.
   Без GSAP (нет интернета) или при prefers-reduced-motion — только снимает прелоадер,
   сайт работает на site.js. */
(function () {
  'use strict';

  var doc = document;
  var root = doc.documentElement;
  var preloader = doc.querySelector('[data-preloader]');

  function hidePreloader() {
    if (!preloader) return;
    preloader.style.animation = 'none';
    preloader.style.display = 'none';
  }

  var gsap = window.gsap;
  var ScrollTrigger = window.ScrollTrigger;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!gsap || !ScrollTrigger || reduce) { hidePreloader(); return; }

  gsap.registerPlugin(ScrollTrigger);
  root.classList.add('motion-ok');

  var fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  var $ = function (s, c) { return (c || doc).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || doc).querySelectorAll(s)); };
  var R = window.RAYAN || {};
  var lenis = null;

  try {
    init();
  } catch (err) {
    // Аварийный выход: ничего не должно остаться скрытым.
    console.warn('[motion] отключено:', err);
    ScrollTrigger.getAll().forEach(function (t) { t.kill(); });
    gsap.globalTimeline.clear();
    gsap.set($$('[data-reveal], [data-reveal] *, [data-hero] *, [data-menu-card], [data-menu-card] *, [data-parallax]'), { clearProps: 'all' });
    if (lenis) lenis.destroy();
    root.classList.remove('motion-ok');
    hidePreloader();
  }

  function init() {
    setupLenis();
    var heroTl = setupHero();
    setupPreloader(heroTl);
    setupReveals();
    setupMarquee();
    setupMenu();
    setupParallax();
    setupMagnetic();
    setupHeader();

    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(function () { ScrollTrigger.refresh(); });
    window.addEventListener('load', function () { ScrollTrigger.refresh(); });
  }

  /* ---------- Плавная прокрутка ---------- */
  function setupLenis() {
    if (typeof window.Lenis !== 'function') return;
    lenis = new window.Lenis({
      duration: 1.15,
      easing: function (t) { return Math.min(1, 1.001 - Math.pow(2, -10 * t)); },
      smoothWheel: true
    });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add(function (time) { lenis.raf(time * 1000); });
    gsap.ticker.lagSmoothing(0);

    // Меню для телефона и панель корзины останавливают прокрутку страницы
    var toggle = function (e) {
      if (e.detail && e.detail.open) lenis.stop(); else lenis.start();
    };
    doc.addEventListener('mnav:toggle', toggle);
    doc.addEventListener('cart:toggle', toggle);
    if (root.classList.contains('cart-open')) lenis.stop(); // корзину открыли до загрузки GSAP
  }

  // Якоря — плавно, с учётом шапки
  doc.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || !root.classList.contains('motion-ok')) return;
    var hash = a.getAttribute('href');
    if (hash.length < 2) return;
    var target = hash === '#top' ? 0 : doc.querySelector(hash);
    if (target === null) return;
    e.preventDefault();
    var header = $('[data-header]');
    var offset = header ? -header.offsetHeight + 1 : 0;
    if (lenis) {
      lenis.start();
      lenis.scrollTo(target, { offset: target === 0 ? 0 : offset, duration: 1.6 });
    } else {
      var y = target === 0 ? 0 : target.getBoundingClientRect().top + window.scrollY + offset;
      window.scrollTo({ top: y, behavior: 'smooth' });
    }
    if (history.replaceState) history.replaceState(null, '', hash);
  });

  /* ---------- Разбиение текста на слова ---------- */
  function splitWords(el) {
    if (el._words) return el._words;
    var words = [];
    (function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (child) {
        if (child.nodeType === 3) {
          var parts = child.textContent.split(/([ \t\n\r]+)/);
          var frag = doc.createDocumentFragment();
          parts.forEach(function (part) {
            if (!part) return;
            if (/^[ \t\n\r]+$/.test(part)) { frag.appendChild(doc.createTextNode(' ')); return; }
            var outer = doc.createElement('span');
            outer.className = 'split-w';
            var inner = doc.createElement('span');
            inner.textContent = part;
            outer.appendChild(inner);
            frag.appendChild(outer);
            words.push(inner);
          });
          node.replaceChild(frag, child);
        } else if (child.nodeType === 1 && child.tagName !== 'BR') {
          walk(child);
        }
      });
    })(el);
    el._words = words;
    return words;
  }

  /* ---------- Первый экран ---------- */
  function setupHero() {
    var hero = $('[data-hero]');
    var tl = gsap.timeline({ paused: true });
    if (!hero) return tl;

    var title = $('[data-hero-title]', hero);
    var words = title ? splitWords(title) : [];
    var items = $$('[data-hero-item]', hero);
    var media = $('[data-hero-media]', hero);
    var photo = media && $('.s-photo', media);
    var img = photo && $('img', photo);
    var badge = $('[data-hero-badge]', hero);

    tl.from(words, { yPercent: 115, rotation: 4, duration: 1.25, ease: 'expo.out', stagger: 0.08 }, 0.1)
      .from(items, { autoAlpha: 0, y: 34, duration: 1.1, ease: 'power3.out', stagger: 0.1 }, 0.35);
    if (photo) {
      tl.fromTo(photo, { clipPath: 'inset(100% 0% 0% 0% round 24px)' },
        { clipPath: 'inset(0% 0% 0% 0% round 24px)', duration: 1.5, ease: 'expo.out', clearProps: 'clipPath' }, 0);
    }
    if (img) tl.from(img, { scale: 1.3, duration: 2, ease: 'expo.out', clearProps: 'transform' }, 0);
    if (badge) {
      tl.from(badge, { autoAlpha: 0, scale: 0.4, rotation: -120, duration: 1.4, ease: 'expo.out' }, 0.6);
      gsap.to($('svg', badge), { rotation: 360, duration: 22, ease: 'none', repeat: -1, transformOrigin: '50% 50%' });
    }

    // Пар над тарелкой
    $$('[data-steam] path', hero).forEach(function (p, i) {
      var len = p.getTotalLength ? p.getTotalLength() : 180;
      var seg = len * 0.45;
      gsap.set(p, { strokeDasharray: seg + ' ' + len * 2, strokeDashoffset: seg, opacity: 0 });
      var t = gsap.timeline({ repeat: -1, delay: 1 + i * 1.05, repeatDelay: 0.3 });
      t.to(p, { strokeDashoffset: -len, duration: 3.4, ease: 'none' }, 0)
        .to(p, { opacity: 0.55, duration: 1.0, ease: 'sine.out' }, 0)
        .to(p, { opacity: 0, duration: 1.4, ease: 'sine.in' }, 2);
    });

    // Параллакс за курсором (только мышь)
    if (fine && media) {
      var mx = gsap.quickTo(media, 'x', { duration: 1.1, ease: 'power3.out' });
      var my = gsap.quickTo(media, 'y', { duration: 1.1, ease: 'power3.out' });
      var bx = badge && gsap.quickTo(badge, 'x', { duration: 1.3, ease: 'power3.out' });
      var by = badge && gsap.quickTo(badge, 'y', { duration: 1.3, ease: 'power3.out' });
      hero.addEventListener('pointermove', function (e) {
        var nx = e.clientX / window.innerWidth - 0.5;
        var ny = e.clientY / window.innerHeight - 0.5;
        mx(-nx * 26); my(-ny * 20);
        if (bx) { bx(nx * 40); by(ny * 34); }
      });
      hero.addEventListener('pointerleave', function () {
        mx(0); my(0);
        if (bx) { bx(0); by(0); }
      });
    }

    // Уход первого экрана при прокрутке
    var out = gsap.timeline({ scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: 1 } });
    if (photo) out.to(photo, { yPercent: -10, ease: 'none' }, 0);
    out.to('[data-hero-text]', { yPercent: 16, autoAlpha: 0.2, ease: 'none' }, 0);

    return tl;
  }

  /* ---------- Прелоадер ---------- */
  function setupPreloader(heroTl) {
    var skip = !preloader || root.classList.contains('preloader-skip') || performance.now() > 2600;
    if (skip) {
      hidePreloader();
      heroTl.play();
      return;
    }
    preloader.style.animation = 'none';
    if (lenis) lenis.stop();
    window.scrollTo(0, 0);

    var tl = gsap.timeline({
      onComplete: function () {
        hidePreloader();
        if (lenis) lenis.start();
      }
    });
    tl.from('.s-preloader__word, .s-preloader__script', { autoAlpha: 0, y: 18, duration: 0.6, ease: 'power3.out', stagger: 0.08 }, 0)
      .fromTo('[data-preloader-fill]', { scaleX: 0 }, { scaleX: 1, duration: 0.95, ease: 'power2.inOut' }, 0.1)
      .to('.s-preloader__inner', { yPercent: -30, autoAlpha: 0, duration: 0.55, ease: 'power3.in' }, 1.05)
      .fromTo(preloader, { clipPath: 'inset(0% 0% 0% 0%)' }, { clipPath: 'inset(0% 0% 100% 0%)', duration: 0.8, ease: 'expo.inOut' }, 1.1)
      .add(function () { heroTl.play(); }, 1.3);
  }

  /* ---------- Появление при прокрутке ---------- */
  function setupReveals() {
    $$('[data-reveal]').forEach(function (el) {
      if (el.closest('[data-hero]')) return;
      var type = el.getAttribute('data-reveal');
      var st = { trigger: el, start: 'top 86%', once: true };

      if (type === 'words') {
        gsap.from(splitWords(el), { yPercent: 115, rotation: 3, duration: 1.25, ease: 'expo.out', stagger: 0.07, scrollTrigger: st });
      } else if (type === 'fade') {
        gsap.from(el, { autoAlpha: 0, y: 40, duration: 1.2, ease: 'power3.out', scrollTrigger: st });
      } else if (type === 'mask') {
        var box = $('.s-photo', el) || el;
        var img = $('img', box);
        var tl = gsap.timeline({ scrollTrigger: st });
        tl.fromTo(box, { clipPath: 'inset(100% 0% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.4, ease: 'expo.out', clearProps: 'clipPath' }, 0);
        if (img && !img.hasAttribute('data-parallax')) tl.from(img, { scale: 1.3, duration: 1.8, ease: 'expo.out', clearProps: 'transform' }, 0);
      } else if (type === 'stagger') {
        gsap.from(el.children, { autoAlpha: 0, y: 50, duration: 1.15, ease: 'expo.out', stagger: 0.12, scrollTrigger: st });
      }
    });

    // Тёмная плашка «Как связаться» раскрывается из узкой
    var connect = $('[data-connect]');
    if (connect) {
      gsap.from(connect, {
        clipPath: 'inset(8% 6% 8% 6% round 48px)', duration: 1.4, ease: 'expo.out', clearProps: 'clipPath',
        scrollTrigger: { trigger: connect, start: 'top 85%', once: true }
      });
    }
  }

  /* ---------- Бегущая строка: скорость и направление от прокрутки ---------- */
  function setupMarquee() {
    var box = $('[data-marquee]');
    var track = box && $('[data-marquee-track]', box);
    if (!track) return;
    var pos = 0, dir = 1, boost = 0, skew = 0, skewTarget = 0, active = false;
    var setX = gsap.quickSetter(track, 'xPercent');
    var setSkew = gsap.quickSetter(track, 'skewX', 'deg');

    ScrollTrigger.create({
      trigger: box, start: 'top bottom', end: 'bottom top',
      onToggle: function (self) { active = self.isActive; },
      onUpdate: function (self) {
        var v = self.getVelocity();
        dir = self.direction;
        boost = Math.min(Math.abs(v) / 110, 16);
        skewTarget = gsap.utils.clamp(-7, 7, -v / 260);
      }
    });

    gsap.ticker.add(function (time, dt) {
      if (!active) return;
      var speed = 1.6 + boost; // % ширины трека в секунду
      pos -= dir * speed * (dt / 1000);
      if (pos <= -50) pos += 50;
      if (pos > 0) pos -= 50;
      boost *= 0.93;
      skewTarget *= 0.9;
      skew += (skewTarget - skew) * 0.12;
      setX(pos);
      setSkew(skew);
    });
  }

  /* ---------- Меню: каскад, смена вкладок, наклон карточек ---------- */
  function setupMenu() {
    var menu = $('[data-menu]');
    if (!menu) return;
    var current = null;

    // Первое появление — каскадом
    gsap.from($$('[data-menu-card]:not([hidden])', menu), {
      y: 70, autoAlpha: 0, rotationX: -12, transformOrigin: '50% 100%',
      duration: 1.1, ease: 'expo.out', stagger: 0.07, clearProps: 'transform',
      scrollTrigger: { trigger: menu, start: 'top 85%', once: true }
    });

    doc.addEventListener('menu:filter', function (e) {
      if (typeof R.applyFilter !== 'function') return;
      e.preventDefault();
      if (current) {
        current.kill();
        current = null;
        gsap.set($$('[data-menu-card]', menu), { clearProps: 'transform,opacity,visibility' });
      }
      var to = e.detail.to;
      var oldCards = $$('[data-menu-card]:not([hidden])', menu);
      var newCards = R.cardsFor(to);
      current = gsap.timeline({ onComplete: function () { current = null; } });
      current.to(oldCards, { y: -26, autoAlpha: 0, duration: 0.34, ease: 'power2.in', stagger: 0.03 })
        .add(function () {
          R.applyFilter(to);
          gsap.set(oldCards, { clearProps: 'transform,opacity,visibility' });
          ScrollTrigger.refresh();
        })
        .fromTo(newCards,
          { y: 60, autoAlpha: 0, rotationX: -14, transformOrigin: '50% 100%' },
          { y: 0, autoAlpha: 1, rotationX: 0, duration: 1.0, ease: 'expo.out', stagger: 0.06, clearProps: 'transform' });
    });

    if (!fine) return;
    $$('[data-menu-card]', menu).forEach(function (card) {
      var inner = $('.v-tile', card);
      if (!inner) return;
      var rx = gsap.quickTo(inner, 'rotationX', { duration: 0.8, ease: 'power3.out' });
      var ry = gsap.quickTo(inner, 'rotationY', { duration: 0.8, ease: 'power3.out' });
      card.addEventListener('pointermove', function (e) {
        var r = card.getBoundingClientRect();
        var px = (e.clientX - r.left) / r.width - 0.5;
        var py = (e.clientY - r.top) / r.height - 0.5;
        ry(px * 12);
        rx(-py * 12);
        card.style.setProperty('--gx', ((px + 0.5) * 100).toFixed(1) + '%');
        card.style.setProperty('--gy', ((py + 0.5) * 100).toFixed(1) + '%');
      });
      card.addEventListener('pointerleave', function () { rx(0); ry(0); });
    });
  }

  /* ---------- Параллакс фото «О кафе» ---------- */
  function setupParallax() {
    $$('[data-parallax]').forEach(function (img) {
      var box = img.closest('.s-photo') || img.parentNode;
      gsap.fromTo(img, { yPercent: -8, scale: 1.18 }, {
        yPercent: 8, scale: 1.18, ease: 'none',
        scrollTrigger: { trigger: box, start: 'top bottom', end: 'bottom top', scrub: true }
      });
    });
  }

  /* ---------- Магнитные кнопки ---------- */
  function setupMagnetic() {
    if (!fine) return;
    $$('[data-magnetic]').forEach(function (el) {
      var x = gsap.quickTo(el, 'x', { duration: 0.6, ease: 'power3.out' });
      var y = gsap.quickTo(el, 'y', { duration: 0.6, ease: 'power3.out' });
      el.addEventListener('pointermove', function (e) {
        var r = el.getBoundingClientRect();
        x((e.clientX - (r.left + r.width / 2)) * 0.3);
        y((e.clientY - (r.top + r.height / 2)) * 0.4);
      });
      el.addEventListener('pointerleave', function () { x(0); y(0); });
    });
  }

  /* ---------- Шапка прячется вниз, появляется вверх ---------- */
  function setupHeader() {
    var header = $('[data-header]');
    if (!header) return;
    ScrollTrigger.create({
      start: 0, end: 'max',
      onUpdate: function (self) {
        if (root.classList.contains('menu-open')) return;
        header.classList.toggle('is-hidden', self.direction === 1 && self.scroll() > 320);
        header.classList.toggle('is-scrolled', self.scroll() > 40);
      }
    });
  }
})();
