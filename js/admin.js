/* Райан · admin.js — админка владельца (admin.html).
   Работает только через RayanStore: вход, доска «Новые · Готовятся · Готовы · Выданы», статусы, удаление,
   фильтр «Сегодня / Все», поиск, новые заказы по подписке (подсветка, звук, счётчик в заголовке).
   Логика — createAdmin(store, opts) без DOM (тесты: node --test tests/). Интерфейс — boot() на странице. */
(function (root, factory) {
  var node = typeof module === 'object' && module && module.exports;
  var core = node ? require('./cart-core.js') : (window.RAYAN && window.RAYAN.CartCore);
  var api = factory(core);
  if (node) module.exports = api;
  if (typeof window !== 'undefined') {
    window.RAYAN = window.RAYAN || {};
    window.RAYAN.Admin = api;
    if (typeof document !== 'undefined' && !node) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', api.boot);
      else api.boot();
    }
  }
})(this, function (Core) {
  'use strict';

  var STATUSES = Core.STATUSES; // ['new', 'cooking', 'ready', 'done']
  var COLUMN_TITLES = { new: 'Новые', cooking: 'Готовятся', ready: 'Готовы', done: 'Выданы' };
  var LOCAL_NOTE = 'Локальный режим: видны только заказы из этого браузера';
  var MSG = {
    auth: 'Неверный email или пароль',
    expired: 'Сессия истекла, войдите снова',
    offline: 'Нет связи. Проверьте интернет и попробуйте ещё раз',
    noBase: 'Не удалось связаться с базой. Проверьте интернет и обновите страницу',
    load: 'Не удалось загрузить заказы. Проверьте интернет — попробуем ещё раз сами',
    status: 'Не удалось изменить статус. Проверьте интернет и нажмите ещё раз',
    remove: 'Не удалось удалить заказ. Проверьте интернет и попробуйте ещё раз'
  };

  /* ---------- Чистые помощники карточки ---------- */
  function digits(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function timeAgo(iso, now) {
    var t = Date.parse(iso);
    if (isNaN(t)) return '';
    var min = Math.floor(((now ? now.getTime() : Date.now()) - t) / 60000);
    if (min < 1) return 'только что';
    if (min < 60) return min + ' мин назад';
    if (min < 24 * 60) return Math.floor(min / 60) + ' ч назад';
    var d = new Date(t);
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + ' в ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function methodText(o) {
    if (o.method === 'hall') return 'В зале · стол № ' + o.table;
    return 'Навынос · ' + (!o.time || o.time === 'asap' ? 'как можно скорее' : 'к ' + o.time);
  }

  function totalText(o) {
    if (o.total == null) return 'без цен';
    return String(Math.round(o.total)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ₸';
  }

  function telHref(phone) { return 'tel:+' + digits(phone); }
  function waHref(phone) { return 'https://wa.me/' + digits(phone); }

  // Поиск: «Р-0042» / «42» — номер; от 5 цифр или с «+» — телефон (8… = 7…); 4 цифры — номер или конец телефона.
  function matches(o, query) {
    var q = String(query == null ? '' : query).trim();
    if (!q) return true;
    if (/^[РрPp#]/.test(q)) return Core.parseOrderNo(q) === Number(o.number);
    var d = digits(q);
    if (!d) return String(o.name || '').toLowerCase().indexOf(q.toLowerCase()) >= 0;
    var phone = digits(o.phone);
    if (d.length >= 5 || q.charAt(0) === '+') {
      if (d.length === 11 && d.charAt(0) === '8') d = '7' + d.slice(1);
      return phone.indexOf(d) >= 0;
    }
    if (Number(d) === Number(o.number)) return true;
    return d.length === 4 && phone.slice(-4) === d;
  }

  function startOfDay(now) {
    var d = new Date(now.getTime());
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
  }

  /* ---------- Состояние админки поверх RayanStore ---------- */
  function createAdmin(store, opts) {
    opts = opts || {};
    var now = opts.now || function () { return new Date(); };
    var onChange = opts.onChange || function () {};
    var onNewOrders = opts.onNewOrders || function () {};

    var state = {
      view: 'loading',          // 'loading' | 'login' | 'board'
      local: store.kind === 'local',
      email: null,
      loginError: '',
      signingIn: false,
      orders: [],
      filter: 'today',          // 'today' | 'all'
      query: '',
      error: '',
      busy: {}                  // id → true, пока идёт запрос по карточке
    };
    var known = null;           // id уже виденных заказов; null — базовая загрузка без сигнала
    var fresh = {};             // id новых, пришедших по подписке
    var unsubscribe = null;
    var seq = 0;

    function emit() { onChange(state); }

    function load(silent) {
      var my = ++seq;
      var q = state.filter === 'today' ? { since: startOfDay(now()) } : {};
      return store.listOrders(q).then(function (list) {
        if (my !== seq || state.view !== 'board') return;
        var arrived = [];
        if (known && !silent) {
          list.forEach(function (o) { if (!known[o.id] && o.status === 'new') { fresh[o.id] = true; arrived.push(o); } });
        }
        known = known || {};
        list.forEach(function (o) { known[o.id] = true; });
        state.orders = list;
        if (state.error === MSG.load) state.error = '';
        emit();
        if (arrived.length) onNewOrders(arrived);
      }, function (e) {
        if (my !== seq || state.view !== 'board') return;
        if (isAuth(e)) return expire();
        state.error = MSG.load;
        emit();
      });
    }

    function isAuth(e) { return !!(e && e.code === 'auth') && !state.local; }

    // Вход отозван или истёк: убрать заказы с экрана, сбросить сессию в браузере, показать вход
    function expire() {
      closeBoard();
      state.view = 'login';
      state.loginError = MSG.expired;
      emit();
      return Promise.resolve(store.signOut()).catch(function () {});
    }

    function openBoard(email) {
      state.view = 'board';
      state.email = email;
      state.loginError = '';
      known = null;
      fresh = {};
      emit();
      if (!unsubscribe) unsubscribe = store.subscribe(function () { load(false); });
      return load(true);
    }

    function closeBoard() {
      if (unsubscribe) { unsubscribe(); unsubscribe = null; }
      seq++;
      state.orders = [];
      state.busy = {};
      state.error = '';
      state.email = null;
      known = null;
      fresh = {};
    }

    function find(id) { return state.orders.filter(function (o) { return o.id === id; })[0]; }

    function move(id, step) {
      var o = find(id);
      if (!o || state.busy[id]) return Promise.resolve();
      var to = STATUSES[STATUSES.indexOf(o.status) + step];
      if (!to) return Promise.resolve();
      state.busy[id] = true;
      state.error = '';
      emit();
      return store.setStatus(id, to).then(function () {
        delete state.busy[id];
        delete fresh[id];
        o.status = to; // сразу на новое место; подписка/перезагрузка подтвердит
        emit();
        return load(true);
      }, function (e) {
        delete state.busy[id];
        if (isAuth(e)) return expire();
        state.error = MSG.status; // заказ остаётся в прежней колонке
        emit();
      });
    }

    return {
      state: state,

      init: function () {
        return store.session().then(function (s) {
          if (s) return openBoard(s.email);
          state.view = 'login';
          emit();
        }, function () {
          state.view = 'login';
          state.loginError = MSG.noBase;
          emit();
        });
      },

      signIn: function (email, password) {
        if (state.signingIn) return Promise.resolve();
        state.signingIn = true;
        state.loginError = '';
        emit();
        return store.signIn(email, password).then(function () {
          return store.session();
        }).then(function (s) {
          state.signingIn = false;
          return openBoard((s && s.email) || String(email || '').trim());
        }, function (e) {
          state.signingIn = false;
          state.loginError = e && e.code === 'auth' ? MSG.auth : MSG.offline;
          emit();
        });
      },

      signOut: function () {
        closeBoard();
        return Promise.resolve().then(function () { return store.signOut(); })
          .catch(function () { /* store сам удаляет сессию в браузере при любом ответе */ }).then(function () {
          state.view = 'login';
          emit();
        });
      },

      refresh: function () { return load(false); },
      advance: function (id) { return move(id, 1); },
      back: function (id) { return move(id, -1); },

      remove: function (id) {
        if (state.busy[id]) return Promise.resolve();
        state.busy[id] = true;
        state.error = '';
        emit();
        return store.deleteOrder(id).then(function () {
          delete state.busy[id];
          state.orders = state.orders.filter(function (o) { return o.id !== id; });
          emit();
        }, function (e) {
          delete state.busy[id];
          if (isAuth(e)) return expire();
          state.error = MSG.remove;
          emit();
        });
      },

      setFilter: function (f) {
        state.filter = f === 'all' ? 'all' : 'today';
        emit();
        return load(true); // смена фильтра — не «новые заказы»
      },

      setQuery: function (q) { state.query = String(q == null ? '' : q); emit(); },
      clearError: function () { state.error = ''; emit(); },

      columns: function () {
        var list = state.orders.filter(function (o) { return matches(o, state.query); });
        return STATUSES.map(function (st) {
          return { status: st, title: COLUMN_TITLES[st], orders: list.filter(function (o) { return o.status === st; }) };
        });
      },

      isFresh: function (id) { var o = find(id); return !!(fresh[id] && o && o.status === 'new'); },

      title: function (base) {
        var n = state.orders.filter(function (o) { return o.status === 'new'; }).length;
        return n ? '(' + n + ') ' + base : base;
      },

      destroy: function () { closeBoard(); }
    };
  }

  /* ======================= Страница admin.html ======================= */
  function boot() {
    var doc = document;
    var rootEl = doc.querySelector('[data-admin]');
    var R = window.RAYAN || {};
    if (!rootEl || !R.RayanStore || rootEl.getAttribute('data-booted')) return;
    rootEl.setAttribute('data-booted', '1');

    var $ = function (s) { return rootEl.querySelector(s); };
    var BASE_TITLE = doc.title;
    var store = R.RayanStore.create(R.config || {});
    var tab = 'new';
    var app;

    var els = {
      loading: $('[data-view="loading"]'), login: $('[data-view="login"]'), board: $('[data-view="board"]'),
      loginForm: $('[data-login]'), loginErr: $('[data-login-error]'), loginBtn: $('[data-login-btn]'),
      who: $('[data-who]'), email: $('[data-email]'), signOut: $('[data-signout]'), localNote: $('[data-local-note]'),
      error: $('[data-error]'), errorText: $('[data-error-text]'), errorClose: $('[data-error-close]'),
      search: $('[data-search]'), filters: rootEl.querySelectorAll('[data-filter]'),
      tabs: rootEl.querySelectorAll('[data-tab]'), cols: $('[data-columns]'), sound: $('[data-sound]')
    };

    /* --- звук: Web Audio, включается первым кликом по странице --- */
    var audio = null;
    function unlockSound() {
      if (audio) return;
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      try { audio = new Ctx(); } catch (e) { audio = null; }
      if (els.sound) els.sound.hidden = true;
    }
    function beep() {
      if (!audio) return;
      try {
        if (audio.state === 'suspended') audio.resume();
        [0, 0.22].forEach(function (at, i) {
          var t = audio.currentTime + at;
          var osc = audio.createOscillator();
          var gain = audio.createGain();
          osc.type = 'sine';
          osc.frequency.value = i ? 1046 : 784;
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
          osc.connect(gain).connect(audio.destination);
          osc.start(t);
          osc.stop(t + 0.2);
        });
      } catch (e) { /* без звука — подсветка и заголовок остаются */ }
    }
    doc.addEventListener('pointerdown', unlockSound, { once: false, capture: true });
    doc.addEventListener('keydown', unlockSound, { capture: true });

    /* --- построение карточки: только textContent, данные клиента в разметку не попадают --- */
    function el(tag, cls, text) {
      var n = doc.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    }

    function card(o) {
      var st = app.state;
      var idx = STATUSES.indexOf(o.status);
      var busy = !!st.busy[o.id];
      var c = el('article', 'a-card' + (app.isFresh(o.id) ? ' is-fresh' : '') + (busy ? ' is-busy' : ''));
      c.setAttribute('data-order', o.id);

      var head = el('header', 'a-card__head');
      head.appendChild(el('span', 'a-card__no', Core.formatOrderNo(o.number)));
      if (o.mode === 'demo') head.appendChild(el('span', 'a-tag', 'демо'));
      if (app.isFresh(o.id)) head.appendChild(el('span', 'a-tag a-tag--new', 'новый'));
      var ago = el('time', 'a-card__ago', timeAgo(o.createdAt, new Date()));
      ago.setAttribute('datetime', o.createdAt);
      head.appendChild(ago);
      c.appendChild(head);

      c.appendChild(el('p', 'a-card__name', o.name));
      var contact = el('div', 'a-card__contact');
      var tel = el('a', 'a-card__phone', Core.formatPhone(o.phone) || o.phone);
      tel.href = telHref(o.phone);
      contact.appendChild(tel);
      var wa = el('a', 'btn btn--sm btn--outline a-card__wa', 'WhatsApp');
      wa.href = waHref(o.phone);
      wa.target = '_blank';
      wa.rel = 'noopener';
      contact.appendChild(wa);
      c.appendChild(contact);

      c.appendChild(el('p', 'a-card__method', methodText(o)));
      var ul = el('ul', 'a-card__items');
      (o.items || []).forEach(function (it) {
        var li = el('li');
        li.appendChild(el('span', null, it.name));
        li.appendChild(el('span', 'a-card__qty', '× ' + it.qty));
        ul.appendChild(li);
      });
      c.appendChild(ul);
      var sum = el('p', 'a-card__total');
      sum.appendChild(el('span', 't-muted', 'Сумма'));
      sum.appendChild(el('strong', null, totalText(o)));
      c.appendChild(sum);
      if (o.comment) c.appendChild(el('p', 'a-card__comment', o.comment));

      var act = el('div', 'a-card__actions');
      if (idx < STATUSES.length - 1) {
        var next = el('button', 'btn a-card__next', busy ? 'Сохраняем…' : 'Дальше → ' + Core.STATUS_LABELS[STATUSES[idx + 1]]);
        next.type = 'button';
        next.setAttribute('data-act', 'advance');
        next.disabled = busy;
        act.appendChild(next);
      }
      if (idx > 0) {
        var back = el('button', 'btn btn--outline btn--sm', '← Назад');
        back.type = 'button';
        back.setAttribute('data-act', 'back');
        back.setAttribute('aria-label', 'Вернуть в «' + Core.STATUS_LABELS[STATUSES[idx - 1]] + '»');
        back.disabled = busy;
        act.appendChild(back);
      }
      var del = el('button', 'a-card__del', 'Удалить');
      del.type = 'button';
      del.setAttribute('data-act', 'remove');
      del.disabled = busy;
      act.appendChild(del);
      c.appendChild(act);
      return c;
    }

    function renderBoard() {
      var cols = app.columns();
      els.cols.textContent = '';
      els.cols.setAttribute('data-active', tab);
      cols.forEach(function (col) {
        var sec = el('section', 'a-col');
        sec.setAttribute('data-status', col.status);
        sec.setAttribute('aria-label', col.title);
        var h = el('h2', 'a-col__title', col.title);
        h.appendChild(el('span', 'a-count', String(col.orders.length)));
        sec.appendChild(h);
        if (!col.orders.length) sec.appendChild(el('p', 'a-col__empty', app.state.query ? 'Ничего не найдено' : 'Пусто'));
        col.orders.forEach(function (o) { sec.appendChild(card(o)); });
        els.cols.appendChild(sec);
      });
      Array.prototype.forEach.call(els.tabs, function (b) {
        var st = b.getAttribute('data-tab');
        var col = cols.filter(function (c) { return c.status === st; })[0];
        b.querySelector('.a-count').textContent = String(col.orders.length);
        b.setAttribute('aria-selected', st === tab ? 'true' : 'false');
      });
    }

    function render(st) {
      els.loading.hidden = st.view !== 'loading';
      els.login.hidden = st.view !== 'login';
      els.board.hidden = st.view !== 'board';
      els.localNote.hidden = !st.local;
      els.who.hidden = st.local || st.view !== 'board';
      els.email.textContent = st.email || '';
      els.loginErr.textContent = st.loginError;
      els.loginErr.hidden = !st.loginError;
      els.loginBtn.disabled = st.signingIn;
      els.loginBtn.textContent = st.signingIn ? 'Входим…' : 'Войти';
      els.error.hidden = !st.error;
      els.errorText.textContent = st.error;
      Array.prototype.forEach.call(els.filters, function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-filter') === st.filter ? 'true' : 'false');
      });
      if (st.view === 'board') renderBoard();
      else els.cols.textContent = '';
      doc.title = st.view === 'board' ? app.title(BASE_TITLE) : BASE_TITLE;
    }

    app = createAdmin(store, {
      onChange: render,
      onNewOrders: function () { tab = 'new'; render(app.state); beep(); }
    });

    els.loginForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = els.loginForm.elements;
      app.signIn(f.email.value, f.password.value).then(function () {
        if (app.state.view === 'board') f.password.value = '';
      });
    });
    els.signOut.addEventListener('click', function () { app.signOut(); });
    els.errorClose.addEventListener('click', function () { app.clearError(); });
    els.search.addEventListener('input', function () { app.setQuery(els.search.value); });
    Array.prototype.forEach.call(els.filters, function (b) {
      b.addEventListener('click', function () { app.setFilter(b.getAttribute('data-filter')); });
    });
    Array.prototype.forEach.call(els.tabs, function (b) {
      b.addEventListener('click', function () { tab = b.getAttribute('data-tab'); render(app.state); });
    });
    els.cols.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var id = btn.closest('[data-order]').getAttribute('data-order');
      var act = btn.getAttribute('data-act');
      if (act === 'advance') app.advance(id);
      else if (act === 'back') app.back(id);
      else if (act === 'remove') {
        var o = app.state.orders.filter(function (x) { return x.id === id; })[0];
        if (o && window.confirm('Удалить заказ ' + Core.formatOrderNo(o.number) + '? Его нельзя будет вернуть.')) app.remove(id);
      }
    });
    // «N мин назад» обновляется само
    setInterval(function () { if (app.state.view === 'board') renderBoard(); }, 30000);

    app.init();
  }

  return {
    createAdmin: createAdmin, boot: boot, matches: matches, timeAgo: timeAgo, methodText: methodText,
    totalText: totalText, telHref: telHref, waHref: waHref, LOCAL_NOTE: LOCAL_NOTE, COLUMN_TITLES: COLUMN_TITLES
  };
});
