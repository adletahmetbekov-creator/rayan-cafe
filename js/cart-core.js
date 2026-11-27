/* Райан · cart-core.js — чистая логика корзины и оформления, без DOM.
   В браузере: window.RAYAN.CartCore. В Node: require('./js/cart-core.js') (тесты). */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (typeof window !== 'undefined') { window.RAYAN = window.RAYAN || {}; window.RAYAN.CartCore = api; }
})(this, function () {
  'use strict';

  var MAX_QTY = 20;
  var MAX_ITEMS = 50;
  var STATUSES = ['new', 'cooking', 'ready', 'done'];
  var STATUS_LABELS = { new: 'Новый', cooking: 'Готовится', ready: 'Готов', done: 'Выдан' };
  var TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

  function items(cart) { return (cart && Array.isArray(cart.items)) ? cart.items : []; }
  function copy(item) {
    return { id: String(item.id), name: String(item.name || ''), price: toPrice(item.price), qty: item.qty };
  }
  function toPrice(p) {
    if (p === null || p === undefined || p === '') return null;
    var n = Number(p);
    return isFinite(n) && n >= 0 ? Math.round(n) : null;
  }
  function clampQty(q) {
    q = Math.floor(Number(q));
    if (!isFinite(q)) return 0;
    return Math.min(MAX_QTY, Math.max(0, q));
  }

  /* ---------- Корзина: всегда возвращается новая ---------- */
  function add(cart, item) {
    var list = items(cart).map(copy);
    var id = String(item.id);
    var found = list.filter(function (i) { return i.id === id; })[0];
    if (found) found.qty = Math.min(MAX_QTY, found.qty + 1);
    else if (list.length < MAX_ITEMS) list.push({ id: id, name: String(item.name || ''), price: toPrice(item.price), qty: 1 });
    return { items: list };
  }

  function setQty(cart, id, qty) {
    var q = clampQty(qty);
    var list = items(cart).map(copy).map(function (i) {
      if (i.id === String(id)) i.qty = q;
      return i;
    }).filter(function (i) { return i.qty > 0; });
    return { items: list };
  }

  function remove(cart, id) {
    return { items: items(cart).map(copy).filter(function (i) { return i.id !== String(id); }) };
  }

  function count(cart) {
    return items(cart).reduce(function (s, i) { return s + (i.qty || 0); }, 0);
  }

  // Сумма — только если цена есть у всех позиций; иначе null («стоимость подтвердит кафе»).
  function total(cart) {
    var sum = 0;
    var list = items(cart);
    for (var k = 0; k < list.length; k++) {
      var p = toPrice(list[k].price);
      if (p === null) return null;
      sum += p * list[k].qty;
    }
    return sum;
  }

  /* ---------- Телефон ---------- */
  function digits(str) { return String(str == null ? '' : str).replace(/\D/g, ''); }

  // '8 702…', '+7 702…', '702…' → '7XXXXXXXXXX' или null
  function normalizePhone(str) {
    var d = digits(str);
    if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
    else if (d.length === 10 && d[0] === '7') d = '7' + d;
    return /^7\d{10}$/.test(d) ? d : null;
  }

  function formatPhone(n) {
    var d = digits(n);
    if (!/^7\d{10}$/.test(d)) return String(n == null ? '' : n);
    return '+7 (' + d.slice(1, 4) + ') ' + d.slice(4, 7) + '-' + d.slice(7, 9) + '-' + d.slice(9, 11);
  }

  // Маска для поля ввода: разделители ставятся только перед следующей цифрой,
  // поэтому стирание назад не «застревает» на скобке или дефисе.
  function maskPhone(str) {
    var d = digits(str);
    if (!d) return '';
    if (d[0] === '8') d = '7' + d.slice(1);
    else if (d[0] !== '7') d = '7' + d;
    d = d.slice(0, 11);
    var out = '+7';
    if (d.length > 1) out += ' (' + d.slice(1, 4);
    if (d.length > 4) out += ') ' + d.slice(4, 7);
    if (d.length > 7) out += '-' + d.slice(7, 9);
    if (d.length > 9) out += '-' + d.slice(9, 11);
    return out;
  }

  /* ---------- Оформление ---------- */
  function str(v) { return String(v == null ? '' : v).trim(); }

  function parseTable(v) {
    var s = str(v);
    if (!/^\d{1,2}$/.test(s)) return null;
    var n = Number(s);
    return n >= 1 && n <= 99 ? n : null;
  }

  // form = { name, phone, method: 'takeaway'|'hall', time: 'asap'|'HH:MM', table, comment, consent }
  function validateCheckout(form) {
    form = form || {};
    var errors = {};
    var name = str(form.name);
    if (name.length < 2 || name.length > 60) errors.name = 'Введите имя — от 2 до 60 символов';
    if (!normalizePhone(form.phone)) errors.phone = 'Введите телефон полностью: +7 (7XX) XXX-XX-XX';
    if (form.method === 'takeaway') {
      var t = str(form.time);
      if (t !== 'asap' && !TIME_RE.test(t)) errors.time = 'Выберите время, к которому забрать заказ';
    } else if (form.method === 'hall') {
      if (parseTable(form.table) === null) errors.table = 'Укажите номер стола — от 1 до 99';
    } else {
      errors.method = 'Выберите: навынос или в зале';
    }
    if (str(form.comment).length > 300) errors.comment = 'Комментарий — не больше 300 символов';
    if (form.consent !== true) errors.consent = 'Без согласия на обработку данных заказ не отправить';
    return { ok: Object.keys(errors).length === 0, errors: errors };
  }

  // Заказ в формате RayanStore.placeOrder
  function buildOrder(cart, form, opts) {
    opts = opts || {};
    var hall = form.method === 'hall';
    return {
      idemKey: opts.idemKey,
      name: str(form.name),
      phone: normalizePhone(form.phone),
      method: hall ? 'hall' : 'takeaway',
      time: hall ? null : str(form.time),
      table: hall ? parseTable(form.table) : null,
      comment: str(form.comment),
      consent: form.consent === true,
      items: items(cart).map(function (i) { return { id: String(i.id), name: String(i.name), qty: i.qty, price: toPrice(i.price) }; }),
      total: total(cart),
      mode: opts.mode === 'live' ? 'live' : 'demo'
    };
  }

  /* ---------- Время навынос ---------- */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // Слоты на сегодня: первый — ближайший кратный шагу не раньше «сейчас + leadMin», последний — до untilHour.
  function timeSlots(now, stepMin, leadMin, untilHour) {
    now = now instanceof Date ? now : new Date();
    stepMin = stepMin || 15;
    leadMin = leadMin == null ? 20 : leadMin;
    untilHour = untilHour == null ? 24 : untilHour;
    var start = now.getHours() * 60 + now.getMinutes() + (now.getSeconds() || now.getMilliseconds() ? 1 : 0) + leadMin;
    start = Math.ceil(start / stepMin) * stepMin;
    var out = [];
    for (var m = start; m < untilHour * 60; m += stepMin) out.push(pad2(Math.floor(m / 60)) + ':' + pad2(m % 60));
    return out;
  }

  /* ---------- Номер заказа ---------- */
  function formatOrderNo(n) {
    var s = String(Math.floor(Number(n)));
    while (s.length < 4) s = '0' + s;
    return 'Р-' + s; // кириллическая «Р»
  }

  function parseOrderNo(v) {
    var s = str(v).replace(/^#/, '');
    var m = /^(?:[РрPp]\s*-?\s*)?(\d{1,9})$/.exec(s);
    if (!m) return null;
    var n = Number(m[1]);
    return n > 0 ? n : null;
  }

  return {
    add: add, setQty: setQty, remove: remove, count: count, total: total,
    validateCheckout: validateCheckout, buildOrder: buildOrder,
    normalizePhone: normalizePhone, formatPhone: formatPhone, maskPhone: maskPhone,
    timeSlots: timeSlots, formatOrderNo: formatOrderNo, parseOrderNo: parseOrderNo,
    STATUSES: STATUSES, STATUS_LABELS: STATUS_LABELS, MAX_QTY: MAX_QTY, MAX_ITEMS: MAX_ITEMS
  };
});
