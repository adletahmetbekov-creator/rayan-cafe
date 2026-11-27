/* Райан · order.js — страница статуса заказа (order.html).
   Номер + последние 4 цифры телефона → шкала «Принят → Готовится → Готов → Выдан».
   Обновляется сама: подписка хранилища и опрос раз в 15 секунд. Телефон в адрес страницы не попадает. */
(function () {
  'use strict';
  var doc = document;
  var R = window.RAYAN || {};
  var Core = R.CartCore;
  if (!Core || !R.RayanStore) return;

  var config = R.config || { mode: 'demo' };
  var store = R.RayanStore.create(config);
  var LAST_KEY = 'rayan-last-order';
  var POLL_MS = 15000;
  var CLIENT_LABELS = { new: 'Принят', cooking: 'Готовится', ready: 'Готов', done: 'Выдан' };
  var TEXTS = {
    new: 'Заказ принят и ждёт своей очереди',
    cooking: 'Заказ готовится',
    ready: 'Заказ готов',
    done: 'Заказ выдан. Приятного аппетита!'
  };

  var $ = function (s, c) { return (c || doc).querySelector(s); };
  var form = $('[data-lookup]');
  var f = form.elements;
  var btn = $('[data-lookup-btn]');
  var msg = $('[data-msg]');
  var card = $('[data-status-card]');
  var current = null; // { number, last4 }
  var lastStatus = null;
  var timer = null;
  var unsubscribe = null;

  doc.querySelectorAll('[data-demo-note]').forEach(function (n) { n.hidden = config.mode === 'live'; });

  function loadLast() {
    try { var raw = localStorage.getItem(LAST_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }

  function showMsg(text) { msg.textContent = text || ''; msg.hidden = !text; }

  function setErr(name, text) {
    var box = $('[data-err="' + name + '"]', form);
    box.textContent = text || '';
    if (text) f[name].setAttribute('aria-invalid', 'true'); else f[name].removeAttribute('aria-invalid');
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function when(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var today = new Date();
    var time = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (d.toDateString() === today.toDateString()) return 'сегодня в ' + time;
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + ' в ' + time;
  }

  function paint(number, st) {
    var idx = Core.STATUSES.indexOf(st.status);
    $('[data-status-no]').textContent = Core.formatOrderNo(number);
    doc.querySelectorAll('[data-track] li').forEach(function (li, i) {
      li.classList.toggle('is-done', i < idx);
      li.classList.toggle('is-current', i === idx);
      if (i === idx) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    if (st.status !== lastStatus) $('[data-status-text]').textContent = TEXTS[st.status] || CLIENT_LABELS[st.status] || '';
    lastStatus = st.status;
    $('[data-status-meta]').textContent = 'Оформлен ' + when(st.createdAt) + ' · статус обновляется сам';
    card.hidden = false;
  }

  function stopWatching() {
    if (timer) { clearInterval(timer); timer = null; }
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  }

  function refresh(fromUser) {
    if (!current) return Promise.resolve();
    var asked = current;
    if (fromUser) { btn.disabled = true; btn.textContent = 'Проверяем…'; }
    return store.orderStatus(asked.number, asked.last4).then(function (st) {
      if (asked !== current) return;
      if (!st) {
        stopWatching();
        card.hidden = true;
        current = null;
        showMsg('Заказ не найден. Проверьте номер и последние 4 цифры телефона — или позвоните в кафе.');
        return;
      }
      showMsg('');
      paint(asked.number, st);
    }, function (err) {
      if (asked !== current) return;
      showMsg(err && err.code === 'network'
        ? 'Не удалось проверить статус: нет связи. Попробуем ещё раз автоматически.'
        : 'Не удалось проверить статус. Попробуйте позже или позвоните в кафе.');
    }).then(function () {
      if (fromUser) { btn.disabled = false; btn.textContent = 'Показать'; }
    });
  }

  function watch(number, last4) {
    stopWatching();
    current = { number: number, last4: last4 };
    lastStatus = null;
    if (history.replaceState) history.replaceState(null, '', '?n=' + encodeURIComponent(Core.formatOrderNo(number)));
    refresh(true);
    timer = setInterval(function () { refresh(false); }, POLL_MS);
    unsubscribe = store.subscribe(function () { refresh(false); });
  }

  f.last4.addEventListener('input', function () {
    var d = f.last4.value.replace(/\D/g, '').slice(0, 4);
    if (d !== f.last4.value) f.last4.value = d;
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var number = Core.parseOrderNo(f.number.value);
    var last4 = f.last4.value.trim();
    setErr('number', number ? '' : 'Введите номер заказа — он на экране «Заказ принят»');
    setErr('last4', /^\d{4}$/.test(last4) ? '' : 'Введите 4 последние цифры телефона');
    if (!number) { f.number.focus(); return; }
    if (!/^\d{4}$/.test(last4)) { f.last4.focus(); return; }
    showMsg('');
    f.number.value = Core.formatOrderNo(number);
    watch(number, last4);
  });

  doc.addEventListener('visibilitychange', function () { if (!doc.hidden) refresh(false); });

  // Номер из адреса (?n=Р-0042) и последний заказ из этого браузера
  var fromUrl = Core.parseOrderNo(new URLSearchParams(location.search).get('n') || '');
  var last = loadLast();
  var number = fromUrl || (last && Number(last.number)) || null;
  if (number) f.number.value = Core.formatOrderNo(number);
  if (number && last && Number(last.number) === number && /^\d{4}$/.test(String(last.last4))) {
    f.last4.value = String(last.last4);
    watch(number, String(last.last4));
  } else if (number) {
    f.last4.focus();
  }
})();
