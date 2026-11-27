/* Райан · cart-ui.js — корзина, панель, оформление и экран «Заказ принят» на index.html.
   Работает без библиотек анимации и без интернета (локальный режим). Зависит от config.js, cart-core.js, store.js.
   Наружу: событие `cart:change` на document (detail: { count }), `cart:toggle` (detail: { open }) для motion.js. */
(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
  var R = (window.RAYAN = window.RAYAN || {});
  var Core = R.CartCore;
  var drawer = doc.querySelector('[data-cart]');
  if (!Core || !R.RayanStore || !drawer) return;

  var config = R.config || { mode: 'demo', supabaseUrl: '', supabaseKey: '' };
  var demo = config.mode !== 'live';
  var store = R.store || (R.store = R.RayanStore.create(config));
  var sessionStore = null;
  try { sessionStore = window.sessionStorage; } catch (e) { /* приватный режим — ключ попытки в памяти */ }
  var attempt = R.RayanStore.orderAttempt(sessionStore); // idemKey: до успеха, очистки или смены состава корзины

  var CART_KEY = 'rayan-cart-v1';
  var DRAFT_KEY = 'rayan-checkout-draft';
  var LAST_KEY = 'rayan-last-order';
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var $ = function (s, c) { return (c || doc).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || doc).querySelectorAll(s)); };

  /* ---------- Хранилище браузера (может быть недоступно — тогда просто без памяти) ---------- */
  function load(storage, key) {
    try { var raw = window[storage].getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function save(storage, key, value) {
    try {
      if (value == null) window[storage].removeItem(key);
      else window[storage].setItem(key, JSON.stringify(value));
    } catch (e) { /* приватный режим и т.п. */ }
  }

  /* ---------- Меню: что можно положить в корзину ---------- */
  var catalog = {};
  var cards = $$('[data-menu-card][data-id]');
  cards.forEach(function (card) {
    var id = card.getAttribute('data-id');
    var nameEl = $('.v-tile__bar span', card);
    var img = $('.s-photo img', card);
    var priceAttr = (card.getAttribute('data-price') || '').trim();
    catalog[id] = {
      id: id,
      name: nameEl ? nameEl.textContent.trim() : id,
      price: priceAttr === '' ? null : Number(priceAttr),
      img: img ? img.getAttribute('src') : ''
    };
  });

  function sanitize(raw) {
    var cart = { items: [] };
    if (!raw || !Array.isArray(raw.items)) return cart;
    raw.items.forEach(function (i) {
      var dish = i && catalog[i.id];
      if (!dish) return; // блюдо убрали из меню
      cart = Core.add(cart, dish);
      cart = Core.setQty(cart, dish.id, i.qty);
    });
    return cart;
  }

  var cart = sanitize(load('localStorage', CART_KEY));

  function setCart(next) {
    cart = next;
    if (!Core.count(cart)) attempt.clear(); // корзину очистили — следующий заказ новый
    save('localStorage', CART_KEY, cart);
    render();
  }

  /* ---------- Кнопки на карточках ---------- */
  var live = $('[data-cart-live]');
  function announce(text) { if (live) { live.textContent = ''; setTimeout(function () { live.textContent = text; }, 30); } }

  function qtyOf(id) {
    var it = cart.items.filter(function (i) { return i.id === id; })[0];
    return it ? it.qty : 0;
  }

  function el(tag, cls, text) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function stepper(dish, where) {
    var box = el('div', 's-stepper');
    var dec = el('button', 's-stepper__btn', '−');
    var out = el('output', 's-stepper__qty');
    var inc = el('button', 's-stepper__btn', '+');
    dec.type = inc.type = 'button';
    dec.setAttribute('aria-label', 'Убрать одну порцию: ' + dish.name);
    inc.setAttribute('aria-label', 'Добавить ещё: ' + dish.name);
    dec.setAttribute('data-dec', where);
    inc.setAttribute('data-inc', where);
    box.appendChild(dec); box.appendChild(out); box.appendChild(inc);
    return box;
  }

  cards.forEach(function (card) {
    var dish = catalog[card.getAttribute('data-id')];
    var tile = $('.v-tile', card);
    if (!tile || !dish) return;
    var wrap = el('div', 's-add');
    var addBtn = el('button', 'btn btn--sm s-add__btn', 'В корзину');
    addBtn.type = 'button';
    addBtn.setAttribute('aria-label', 'В корзину: ' + dish.name);
    var st = stepper(dish, 'card');
    wrap.appendChild(addBtn);
    wrap.appendChild(st);
    tile.appendChild(wrap);
    card._cart = { add: addBtn, stepper: st, qty: $('output', st), dec: $('[data-dec]', st), inc: $('[data-inc]', st) };

    addBtn.addEventListener('click', function () {
      setCart(Core.add(cart, dish));
      announce(dish.name + ': в корзине ' + qtyOf(dish.id));
      card._cart.inc.focus();
    });
    card._cart.inc.addEventListener('click', function () {
      setCart(Core.add(cart, dish));
      announce(dish.name + ': в корзине ' + qtyOf(dish.id));
    });
    card._cart.dec.addEventListener('click', function () {
      var q = qtyOf(dish.id) - 1;
      setCart(Core.setQty(cart, dish.id, q));
      announce(q > 0 ? dish.name + ': в корзине ' + q : dish.name + ' убран из корзины');
      if (q <= 0) addBtn.focus();
    });
  });

  /* ---------- Отрисовка ---------- */
  var list = $('[data-cart-list]', drawer);
  var empty = $('[data-cart-empty]', drawer);
  var foot = $('[data-cart-foot]', drawer);
  var totalEl = $('[data-cart-total]', drawer);

  function money(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ₸'; }
  function totalText(c) {
    var t = Core.total(c);
    return t === null ? 'Стоимость подтвердит кафе' : money(t);
  }

  function thumb(dish) {
    var box = el('span', 'v-ph s-thumb');
    box.setAttribute('aria-hidden', 'true');
    if (dish && dish.img) {
      var img = el('img');
      img.alt = '';
      img.src = dish.img;
      img.addEventListener('error', function () { img.remove(); });
      box.appendChild(img);
    }
    return box;
  }

  function renderList() {
    var focusedId = doc.activeElement && doc.activeElement.closest && doc.activeElement.closest('[data-line]');
    var focusKey = focusedId ? focusedId.getAttribute('data-line') + '|' + (doc.activeElement.getAttribute('data-inc') ? 'inc' : doc.activeElement.getAttribute('data-dec') ? 'dec' : 'rm') : '';
    list.textContent = '';
    cart.items.forEach(function (it) {
      var dish = catalog[it.id] || it;
      var li = el('li', 's-line');
      li.setAttribute('data-line', it.id);
      li.appendChild(thumb(dish));
      var info = el('div', 's-line__info');
      info.appendChild(el('span', 's-line__name', it.name));
      info.appendChild(el('span', 's-line__price t-caption t-muted', it.price == null ? 'цена уточняется' : money(it.price)));
      li.appendChild(info);
      var st = stepper(dish, 'line');
      $('output', st).textContent = it.qty;
      $('[data-inc]', st).disabled = it.qty >= Core.MAX_QTY;
      li.appendChild(st);
      var rm = el('button', 's-line__rm');
      rm.type = 'button';
      rm.setAttribute('aria-label', 'Удалить из корзины: ' + it.name);
      rm.setAttribute('data-rm', '');
      rm.innerHTML = '<span></span><span></span>';
      li.appendChild(rm);
      list.appendChild(li);
    });
    if (focusKey) { // фокус остаётся на той же кнопке после перерисовки
      var parts = focusKey.split('|');
      var line = $('[data-line="' + parts[0] + '"]', list);
      var target = line && $(parts[1] === 'inc' ? '[data-inc]' : parts[1] === 'dec' ? '[data-dec]' : '[data-rm]', line);
      if (target && !target.disabled) target.focus();
      else if (!line) focusPanelStart();
    }
  }

  function render() {
    var n = Core.count(cart);
    $$('[data-cart-count]').forEach(function (b) { b.textContent = n; b.hidden = n === 0; });
    $$('[data-cart-open]').forEach(function (b) {
      b.setAttribute('aria-label', n ? 'Корзина: ' + n + ' шт.' : 'Корзина пуста');
    });
    var fab = $('[data-cart-fab]');
    if (fab) fab.hidden = n === 0;

    cards.forEach(function (card) {
      var c = card._cart;
      if (!c) return;
      var q = qtyOf(card.getAttribute('data-id'));
      c.add.hidden = q > 0;
      c.stepper.hidden = q === 0;
      c.qty.textContent = q;
      c.inc.disabled = q >= Core.MAX_QTY;
    });

    renderList();
    empty.hidden = n > 0;
    list.hidden = n === 0;
    foot.hidden = n === 0;
    totalEl.textContent = totalText(cart);
    doc.dispatchEvent(new CustomEvent('cart:change', { detail: { count: n } }));
  }

  list.addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    var line = btn && btn.closest('[data-line]');
    if (!line) return;
    var id = line.getAttribute('data-line');
    if (btn.hasAttribute('data-inc')) setCart(Core.add(cart, catalog[id] || { id: id }));
    else if (btn.hasAttribute('data-dec')) setCart(Core.setQty(cart, id, qtyOf(id) - 1));
    else if (btn.hasAttribute('data-rm')) setCart(Core.remove(cart, id));
  });

  // Корзина из другой вкладки
  window.addEventListener('storage', function (e) {
    if (e.key === CART_KEY || e.key === null) {
      cart = sanitize(load('localStorage', CART_KEY));
      if (!Core.count(cart)) attempt.clear();
      render();
    }
  });

  /* ---------- Панель: открыть / закрыть, фокус внутри ---------- */
  var panel = $('[data-cart-panel]', drawer);
  var title = $('[data-cart-title]', drawer);
  var step = 'cart';
  var opener = null;
  var closeTimer = null;
  var TITLES = { cart: 'Корзина', checkout: 'Оформление заказа', done: 'Заказ принят' };

  function isOpen() { return !drawer.hidden && drawer.classList.contains('is-open'); }

  function focusPanelStart() { title.focus({ preventScroll: true }); }

  function showStep(name) {
    if (name === 'checkout' && !Core.count(cart)) name = 'cart';
    step = name;
    $$('[data-step]', drawer).forEach(function (s) { s.hidden = s.getAttribute('data-step') !== name; });
    title.textContent = TITLES[name];
    panel.setAttribute('data-current', name);
    if (name === 'checkout') enterCheckout();
    var body = $('[data-step="' + name + '"] .s-drawer__body', drawer);
    if (body) body.scrollTop = 0;
    if (isOpen()) focusPanelStart();
  }

  function openCart(e) {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    opener = (e && e.currentTarget) || doc.activeElement;
    drawer.hidden = false;
    void drawer.offsetWidth; // чтобы сработал переход
    drawer.classList.add('is-open');
    root.classList.add('cart-open');
    doc.dispatchEvent(new CustomEvent('cart:toggle', { detail: { open: true } }));
    showStep(step === 'done' ? 'cart' : step);
    focusPanelStart();
  }

  function closeCart(restoreFocus) {
    if (drawer.hidden) return;
    drawer.classList.remove('is-open');
    root.classList.remove('cart-open');
    doc.dispatchEvent(new CustomEvent('cart:toggle', { detail: { open: false } }));
    if (step === 'done') step = 'cart';
    closeTimer = setTimeout(function () { drawer.hidden = true; closeTimer = null; }, reduce ? 0 : 320);
    if (restoreFocus !== false && opener && opener.focus && doc.contains(opener)) opener.focus({ preventScroll: true });
  }

  $$('[data-cart-open]').forEach(function (b) { b.addEventListener('click', openCart); });
  $$('[data-cart-close]', drawer).forEach(function (b) { b.addEventListener('click', function () { closeCart(); }); });
  $('[data-cart-tomenu]', drawer).addEventListener('click', function () { closeCart(false); });
  $('[data-cart-checkout]', drawer).addEventListener('click', function () { showStep('checkout'); });
  $('[data-cart-back]', drawer).addEventListener('click', function () { showStep('cart'); });

  doc.addEventListener('keydown', function (e) {
    if (!isOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); closeCart(); return; }
    if (e.key !== 'Tab') return;
    var items = $$('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', panel)
      .filter(function (n) { return n.offsetParent !== null || n === doc.activeElement; });
    if (!items.length) { e.preventDefault(); return; }
    var first = items[0];
    var last = items[items.length - 1];
    var inside = panel.contains(doc.activeElement);
    if (e.shiftKey && (doc.activeElement === first || doc.activeElement === title || !inside)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (doc.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
  });
  // Фокус не уходит из открытой панели (например, кликом мыши по странице — её закрывает фон)
  doc.addEventListener('focusin', function (e) {
    if (isOpen() && !panel.contains(e.target)) focusPanelStart();
  });

  /* ---------- Оформление ---------- */
  var form = $('[data-checkout]', drawer);
  var f = form.elements;
  var submitBtn = $('[data-submit]', form);
  var submitLabel = submitBtn.textContent;
  var formError = $('[data-form-error]', form);
  var consentHint = $('[data-consent-hint]', form);
  var counter = $('[data-comment-count]', form);
  var FIELDS = ['name', 'phone', 'method', 'time', 'table', 'comment', 'consent'];
  var attempted = false;
  var sending = false;

  $$('[data-demo-note]').forEach(function (n) { n.hidden = !demo; });

  function method() {
    var r = $('input[name="method"]:checked', form);
    return r ? r.value : '';
  }

  function readForm() {
    return {
      name: f.name.value, phone: f.phone.value, method: method(), time: f.time.value,
      table: f.table.value, comment: f.comment.value, consent: f.consent.checked
    };
  }

  function syncMethod() {
    var m = method();
    $$('[data-when]', form).forEach(function (box) { box.hidden = box.getAttribute('data-when') !== m; });
  }

  function syncSubmit() {
    submitBtn.disabled = sending || !f.consent.checked;
    consentHint.hidden = f.consent.checked;
  }

  function fillSlots() {
    var keep = f.time.value || 'asap';
    var slots = Core.timeSlots(new Date());
    f.time.textContent = '';
    var asap = el('option', null, 'Как можно скорее');
    asap.value = 'asap';
    f.time.appendChild(asap);
    slots.forEach(function (s) {
      var o = el('option', null, 'К ' + s);
      o.value = s;
      f.time.appendChild(o);
    });
    f.time.value = slots.indexOf(keep) >= 0 ? keep : 'asap';
  }

  function saveDraft() {
    save('sessionStorage', DRAFT_KEY, {
      name: f.name.value, phone: f.phone.value, method: method(), time: f.time.value, table: f.table.value, comment: f.comment.value
    });
  }

  function restoreDraft() {
    var d = load('sessionStorage', DRAFT_KEY);
    if (!d) return;
    if (!f.name.value && d.name) f.name.value = String(d.name).slice(0, 60);
    if (!f.phone.value && d.phone) f.phone.value = Core.maskPhone(d.phone);
    if (!method() && (d.method === 'takeaway' || d.method === 'hall')) $('input[name="method"][value="' + d.method + '"]', form).checked = true;
    if (d.time) f.time.value = d.time;
    if (!f.time.value) f.time.value = 'asap';
    if (!f.table.value && d.table) f.table.value = String(d.table).slice(0, 2);
    if (!f.comment.value && d.comment) f.comment.value = String(d.comment).slice(0, 300);
  }

  var checkoutReady = false;
  function enterCheckout() {
    fillSlots();
    if (!checkoutReady) { restoreDraft(); checkoutReady = true; }
    syncMethod();
    syncSubmit();
    updateCounter();
  }

  function updateCounter() { if (counter) counter.textContent = f.comment.value.length + ' / 300'; }

  function fieldInput(name) {
    if (name === 'method') return $('input[name="method"]', form);
    return f[name];
  }

  function showErrors(errors) {
    FIELDS.forEach(function (name) {
      var msg = errors[name] || '';
      var box = $('[data-err="' + name + '"]', form);
      if (box) box.textContent = msg;
      var input = name === 'method' ? $('[data-field="method"]', form) : f[name];
      if (input) {
        if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
      }
    });
  }

  function focusFirstError(errors) {
    for (var i = 0; i < FIELDS.length; i++) {
      if (errors[FIELDS[i]]) {
        var input = fieldInput(FIELDS[i]);
        if (input && input.focus) input.focus();
        return;
      }
    }
  }

  function revalidate() {
    if (attempted) showErrors(Core.validateCheckout(readForm()).errors);
  }

  // Маска телефона: «+7 (7XX) XXX-XX-XX»
  f.phone.addEventListener('focus', function () { if (!f.phone.value) f.phone.value = '+7 '; });
  f.phone.addEventListener('blur', function () { if (/^\+7\s*$/.test(f.phone.value)) f.phone.value = ''; });
  f.phone.addEventListener('input', function () {
    var atEnd = f.phone.selectionStart === f.phone.value.length;
    var v = f.phone.value;
    // Поле начинается с «+7 »: набранную или вставленную после него «8» (или «7») код страны не считаем
    var d = v.replace(/\D/g, '');
    if (d === '78') v = '+7 ';
    else if (d.length === 12 && (d.slice(0, 2) === '78' || d.slice(0, 2) === '77')) v = '7' + d.slice(2);
    var masked = /^\+7\s*$/.test(v) ? v : Core.maskPhone(v);
    if (masked !== f.phone.value) {
      f.phone.value = masked;
      if (atEnd) f.phone.setSelectionRange(masked.length, masked.length);
    }
  });
  f.table.addEventListener('input', function () {
    var d = f.table.value.replace(/\D/g, '').slice(0, 2);
    if (d !== f.table.value) f.table.value = d;
  });

  form.addEventListener('input', function (e) {
    if (e.target === f.comment) updateCounter();
    if (e.target.name === 'method') syncMethod();
    syncSubmit();
    saveDraft();
    revalidate();
  });
  form.addEventListener('change', function (e) {
    if (e.target.name === 'method') syncMethod();
    syncSubmit();
    saveDraft();
    revalidate();
  });
  f.time.addEventListener('focus', function () {
    // слоты устаревают, пока форма открыта
    var first = Core.timeSlots(new Date())[0];
    if (f.time.options[1] && f.time.options[1].value !== first) fillSlots();
  });

  function setSending(on) {
    sending = on;
    submitBtn.textContent = on ? 'Отправляем…' : submitLabel;
    submitBtn.setAttribute('aria-busy', on ? 'true' : 'false');
    form.classList.toggle('is-sending', on);
    syncSubmit();
  }

  function showFormError(text) {
    formError.textContent = text;
    formError.hidden = !text;
  }

  function errorText(err) {
    var code = err && err.code;
    if (code === 'network') return 'Не удалось отправить. Проверьте интернет и попробуйте ещё раз';
    if (code === 'invalid') return 'Заказ не принят: проверьте имя, телефон и состав заказа';
    return 'Что-то пошло не так. Попробуйте ещё раз или позвоните в кафе';
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (sending) return; // второй клик, пока идёт отправка, ничего не делает
    attempted = true;
    var data = readForm();
    var check = Core.validateCheckout(data);
    showErrors(check.errors);
    if (!check.ok) { focusFirstError(check.errors); return; }
    if (!Core.count(cart)) { showStep('cart'); return; }

    // Один ключ на попытку с этим составом корзины: правка полей его не меняет, поэтому повтор после обрыва
    // сети (заказ мог записаться) вернёт тот же номер; изменили блюда или количество — новый ключ, новый заказ
    var order = Core.buildOrder(cart, data, { idemKey: attempt.key(cart.items), mode: config.mode });

    showFormError('');
    setSending(true);
    var request;
    try { request = Promise.resolve(store.placeOrder(order)); } catch (err) { request = Promise.reject(err); }
    request.then(function (res) {
      attempt.clear();
      done(res.number, order);
    }, function (err) {
      showFormError(errorText(err));
    }).then(function () { setSending(false); });
  });

  /* ---------- Готово ---------- */
  function methodText(o) {
    if (o.method === 'hall') return 'В зале · стол № ' + o.table;
    return o.time === 'asap' ? 'Навынос · как можно скорее' : 'Навынос · к ' + o.time;
  }

  function done(number, order) {
    var no = Core.formatOrderNo(number);
    save('localStorage', LAST_KEY, { number: number, last4: order.phone.slice(-4) });
    $('[data-done-number]', drawer).textContent = no;
    $('[data-done-method]', drawer).textContent = methodText(order);
    var ul = $('[data-done-list]', drawer);
    ul.textContent = '';
    order.items.forEach(function (it) {
      var li = el('li');
      li.appendChild(el('span', null, it.name));
      li.appendChild(el('span', 't-muted', '× ' + it.qty));
      ul.appendChild(li);
    });
    $('[data-done-total]', drawer).textContent = totalText(order);
    $('[data-done-status]', drawer).href = 'order.html?n=' + encodeURIComponent(no);

    // Корзина и форма очищены. Имя и телефон не переносим в следующий заказ: человек, начав печатать в
    // предзаполненное поле, дописывал к старому значению («Тест» + «Асель» = «ТестАсель»). Подсказку
    // прошлых значений даёт сам браузер по autocomplete — она заменяет поле целиком, а не дописывает.
    f.name.value = '';
    f.phone.value = '';
    f.comment.value = '';
    updateCounter();
    f.consent.checked = false;
    attempted = false;
    showErrors({});
    saveDraft();
    setCart({ items: [] });
    showStep('done');
  }

  render();
})();
