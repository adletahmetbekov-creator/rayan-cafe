/* Райан · store.js — граница хранения заказов (RayanStore).
   RayanStore.create(config) → LocalStore, если ключи Supabase пустые, иначе SupabaseStore.
   Сайт и админка знают только этот интерфейс (см. interfaces.md). Все методы — Promise.
   В браузере: window.RAYAN.RayanStore. В Node: require('./js/store.js') (тесты LocalStore). */
(function (root, factory) {
  var core = (typeof module === 'object' && module && module.exports)
    ? require('./cart-core.js')
    : (window.RAYAN && window.RAYAN.CartCore);
  var api = factory(core);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (typeof window !== 'undefined') { window.RAYAN = window.RAYAN || {}; window.RAYAN.RayanStore = api; }
})(this, function (Core) {
  'use strict';

  var ORDERS_KEY = 'rayan-orders-v1';
  var AUTH_KEY = 'rayan-admin-auth'; // где supabase-js держит сессию админа
  var POLL_MS = 15000;
  var SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
  var hasWindow = typeof window !== 'undefined';

  function fail(code, message) {
    var e = new Error(message || code);
    e.code = code;
    return e;
  }

  function uuid() {
    var c = (typeof crypto !== 'undefined') ? crypto : null;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (ch) {
      var r = Math.random() * 16 | 0;
      return (ch === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }

  function toTime(v) {
    if (v == null || v === '') return null;
    var t = v instanceof Date ? v.getTime() : (typeof v === 'number' ? v : Date.parse(v));
    return isNaN(t) ? null : t;
  }

  // Та же проверка, что делает place_order на сервере (supabase/schema.sql).
  function checkOrder(o) {
    if (!o || typeof o !== 'object') return 'нет заказа';
    var key = String(o.idemKey == null ? '' : o.idemKey).trim();
    if (!key || key.length > 100) return 'нет ключа заказа';
    var v = Core.validateCheckout({
      name: o.name, phone: o.phone, method: o.method, time: o.time,
      table: o.table == null ? '' : String(o.table), comment: o.comment, consent: o.consent
    });
    if (!v.ok) return Object.keys(v.errors).map(function (k) { return v.errors[k]; }).join('; ');
    if (!Array.isArray(o.items) || o.items.length < 1 || o.items.length > Core.MAX_ITEMS) return 'в заказе должно быть от 1 до 50 позиций';
    for (var i = 0; i < o.items.length; i++) {
      var it = o.items[i] || {};
      var qty = it.qty;
      if (!it.id || !String(it.name || '').trim() || String(it.name).length > 80) return 'позиция без названия';
      if (typeof qty !== 'number' || Math.floor(qty) !== qty || qty < 1 || qty > Core.MAX_QTY) return 'количество — от 1 до 20';
      if (it.price != null && (typeof it.price !== 'number' || Math.floor(it.price) !== it.price || it.price < 0 || it.price > 999999)) return 'неверная цена';
    }
    return '';
  }

  function cleanOrder(o) {
    var hall = o.method === 'hall';
    var items = o.items.map(function (it) {
      return { id: String(it.id), name: String(it.name).trim(), qty: it.qty, price: it.price == null ? null : Math.round(it.price) };
    });
    return {
      name: String(o.name).trim(),
      phone: Core.normalizePhone(o.phone),
      method: hall ? 'hall' : 'takeaway',
      time: hall ? null : String(o.time).trim(),
      table: hall ? Number(o.table) : null,
      comment: String(o.comment == null ? '' : o.comment).trim(),
      items: items,
      total: Core.total({ items: items }), // сумму не берём у клиента — считаем сами
      mode: o.mode === 'live' ? 'live' : 'demo'
    };
  }

  /* ======================= LocalStore ======================= */
  function LocalStore(config, opts) {
    var storage = opts.storage || (hasWindow ? window.localStorage : null);
    var pollMs = opts.pollMs == null ? POLL_MS : opts.pollMs;
    var listeners = [];

    function readRaw() {
      try { return storage.getItem(ORDERS_KEY); } catch (e) { return null; }
    }
    function read() {
      var raw = readRaw();
      try {
        var db = raw ? JSON.parse(raw) : null;
        if (db && Array.isArray(db.orders) && typeof db.seq === 'number') return db;
      } catch (e) { /* испорченные данные — начинаем заново */ }
      return { seq: 0, orders: [] };
    }
    function write(db) {
      try { storage.setItem(ORDERS_KEY, JSON.stringify(db)); } catch (e) {
        throw fail('unknown', 'Браузер не дал сохранить заказ');
      }
      notify();
    }
    function notify() {
      listeners.slice().forEach(function (cb) { try { cb(); } catch (e) { /* чужая ошибка не ломает запись */ } });
    }
    function run(fn) {
      return new Promise(function (resolve) { resolve(fn()); });
    }
    function publicOrder(o) {
      return {
        id: o.id, number: o.number, createdAt: o.createdAt, status: o.status, name: o.name, phone: o.phone,
        method: o.method, time: o.time, table: o.table, comment: o.comment,
        items: o.items.map(function (i) { return { id: i.id, name: i.name, qty: i.qty, price: i.price }; }),
        total: o.total, mode: o.mode
      };
    }

    return {
      kind: 'local',

      placeOrder: function (order) {
        return run(function () {
          var db = read();
          var key = order && String(order.idemKey == null ? '' : order.idemKey).trim();
          var same = key && db.orders.filter(function (o) { return o.idemKey === key; })[0];
          if (same) return { number: same.number };
          var problem = checkOrder(order);
          if (problem) throw fail('invalid', problem);
          var clean = cleanOrder(order);
          db.seq += 1;
          clean.id = uuid();
          clean.number = db.seq;
          clean.createdAt = new Date().toISOString();
          clean.status = 'new';
          clean.consent = true;
          clean.idemKey = key;
          db.orders.push(clean);
          write(db);
          return { number: clean.number };
        });
      },

      orderStatus: function (number, phoneLast4) {
        return run(function () {
          var n = Number(number);
          var last4 = String(phoneLast4 == null ? '' : phoneLast4);
          if (!/^\d{4}$/.test(last4)) return null;
          var o = read().orders.filter(function (x) { return x.number === n; })[0];
          if (!o || String(o.phone).slice(-4) !== last4) return null;
          return { status: o.status, createdAt: o.createdAt };
        });
      },

      // Локально админка без пароля: видны только заказы этого браузера.
      signIn: function () { return Promise.resolve(true); },
      signOut: function () { return Promise.resolve(); },
      session: function () { return Promise.resolve({ email: 'local' }); },

      listOrders: function (q) {
        return run(function () {
          var since = toTime(q && q.since);
          return read().orders
            .filter(function (o) { return since === null || toTime(o.createdAt) >= since; })
            .sort(function (a, b) { return toTime(b.createdAt) - toTime(a.createdAt) || b.number - a.number; })
            .map(publicOrder);
        });
      },

      setStatus: function (id, status) {
        return run(function () {
          if (Core.STATUSES.indexOf(status) < 0) throw fail('invalid', 'Неизвестный статус');
          var db = read();
          var o = db.orders.filter(function (x) { return x.id === id; })[0];
          if (!o) throw fail('invalid', 'Заказ не найден');
          o.status = status;
          write(db);
        });
      },

      deleteOrder: function (id) {
        return run(function () {
          var db = read();
          db.orders = db.orders.filter(function (x) { return x.id !== id; });
          write(db);
        });
      },

      subscribe: function (callback) {
        listeners.push(callback);
        var last = readRaw();
        var onStorage = function (e) { if (!e || e.key === ORDERS_KEY || e.key === null) { last = readRaw(); callback(); } };
        var timer = null;
        if (hasWindow) window.addEventListener('storage', onStorage);
        if (pollMs > 0) {
          timer = setInterval(function () {
            var now = readRaw();
            if (now !== last) { last = now; callback(); }
          }, pollMs);
        }
        return function unsubscribe() {
          listeners = listeners.filter(function (cb) { return cb !== callback; });
          if (hasWindow) window.removeEventListener('storage', onStorage);
          if (timer) clearInterval(timer);
        };
      }
    };
  }

  /* ======================= SupabaseStore ======================= */
  var libPromise = null;
  function loadSupabase() {
    if (window.supabase && typeof window.supabase.createClient === 'function') return Promise.resolve(window.supabase);
    if (libPromise) return libPromise;
    libPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = SUPABASE_CDN;
      s.async = true;
      s.onload = function () {
        if (window.supabase && typeof window.supabase.createClient === 'function') resolve(window.supabase);
        else { libPromise = null; reject(fail('network', 'Не загрузилась библиотека Supabase')); }
      };
      s.onerror = function () {
        libPromise = null; // следующая попытка загрузит заново
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(fail('network', 'Не загрузилась библиотека Supabase'));
      };
      document.head.appendChild(s);
    });
    return libPromise;
  }

  function mapError(e) {
    if (e && e.code && ['network', 'invalid', 'unknown', 'auth'].indexOf(e.code) >= 0 && e instanceof Error) return e;
    var msg = String((e && e.message) || '');
    if (e && (e.code === '22023' || e.code === 'P0001')) return fail('invalid', msg);
    // просроченный/отозванный вход: PostgREST PGRST301–303, 401, «JWT expired»
    if (e && (/^PGRST30[123]$/.test(String(e.code || '')) || e.status === 401 || /jwt|refresh token/i.test(msg))) {
      return fail('auth', msg);
    }
    if (/fetch|network|load failed|timeout|abort/i.test(msg) || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return fail('network', msg);
    }
    return fail('unknown', msg);
  }

  function fromRow(r) {
    return {
      id: r.id, number: Number(r.number), createdAt: r.created_at, status: r.status, name: r.name, phone: r.phone,
      method: r.method, time: r.pickup_time, table: r.table_no, comment: r.comment || '',
      items: Array.isArray(r.items) ? r.items : [], total: r.total == null ? null : Number(r.total), mode: r.mode
    };
  }

  function SupabaseStore(config, opts) {
    var pollMs = opts.pollMs == null ? POLL_MS : opts.pollMs;
    var storage = opts.storage || (hasWindow ? window.localStorage : null);
    var clientPromise = null;

    function client() {
      if (!clientPromise) {
        clientPromise = loadSupabase().then(function (lib) {
          return lib.createClient(config.supabaseUrl, config.supabaseKey, {
            auth: { persistSession: true, autoRefreshToken: true, storageKey: AUTH_KEY }
          });
        });
        clientPromise.catch(function () { clientPromise = null; });
      }
      return clientPromise;
    }

    // Вызов клиента → данные или Error с code
    function call(fn) {
      return client().then(fn).then(function (res) {
        if (res && res.error) throw mapError(res.error);
        return res ? res.data : undefined;
      }).catch(function (e) { throw mapError(e); });
    }

    // Только для вошедшего: без сессии RLS молча вернёт пустой список — вместо этого code 'auth'
    function authed(fn) {
      return call(function (c) {
        return c.auth.getSession().then(function (res) {
          if (res && res.error) return res;
          if (!(res && res.data && res.data.session)) throw fail('auth', 'Сессия истекла');
          return fn(c);
        });
      });
    }

    // Удалить сессию из браузера без сервера (выход без интернета)
    function dropLocalSession() {
      try {
        if (storage) { storage.removeItem(AUTH_KEY); storage.removeItem(AUTH_KEY + '-code-verifier'); }
      } catch (e) { /* хранилище недоступно — сессии там и нет */ }
      var old = clientPromise;
      clientPromise = null; // следующий вызов создаст клиента без сессии в памяти
      if (old) old.then(function (c) { try { c.auth.stopAutoRefresh && c.auth.stopAutoRefresh(); } catch (e) {} }, function () {});
    }

    return {
      kind: 'supabase',

      placeOrder: function (order) {
        var problem = checkOrder(order);
        if (problem) return Promise.reject(fail('invalid', problem));
        var p = cleanOrder(order);
        p.idemKey = String(order.idemKey).trim();
        p.consent = true;
        return call(function (c) { return c.rpc('place_order', { p: p }); })
          .then(function (n) { return { number: Number(n) }; });
      },

      orderStatus: function (number, phoneLast4) {
        return call(function (c) {
          return c.rpc('order_status', { p_number: Number(number), p_last4: String(phoneLast4 == null ? '' : phoneLast4) });
        }).then(function (rows) {
          var r = Array.isArray(rows) ? rows[0] : rows;
          return r ? { status: r.status, createdAt: r.created_at } : null;
        });
      },

      signIn: function (email, password) {
        return client().then(function (c) {
          return c.auth.signInWithPassword({ email: String(email || '').trim(), password: String(password || '') });
        }).then(function (res) {
          if (res.error) {
            var m = mapError(res.error);
            if (m.code === 'network') throw m;
            throw fail('auth', 'Неверный email или пароль');
          }
          return true;
        }, function (e) { throw mapError(e); });
      },

      // Выход всегда удаляет сессию в этом браузере, что бы ни ответил сервер
      signOut: function () {
        return call(function (c) { return c.auth.signOut({ scope: 'local' }); })
          .then(function () {}, function () { /* сеть/сервер — ниже удалим сами */ })
          .then(function () { dropLocalSession(); });
      },

      session: function () {
        return call(function (c) { return c.auth.getSession(); }).then(function (data) {
          var s = data && data.session;
          return s && s.user ? { email: s.user.email } : null;
        });
      },

      listOrders: function (q) {
        var since = toTime(q && q.since);
        return authed(function (c) {
          var req = c.from('orders').select('*').order('created_at', { ascending: false });
          if (since !== null) req = req.gte('created_at', new Date(since).toISOString());
          return req;
        }).then(function (rows) { return (rows || []).map(fromRow); });
      },

      setStatus: function (id, status) {
        if (Core.STATUSES.indexOf(status) < 0) return Promise.reject(fail('invalid', 'Неизвестный статус'));
        return authed(function (c) { return c.from('orders').update({ status: status }).eq('id', id); }).then(function () {});
      },

      deleteOrder: function (id) {
        return authed(function (c) { return c.from('orders').delete().eq('id', id); }).then(function () {});
      },

      // Realtime (видит только вошедший админ — так устроен RLS) + опрос раз в 15 с на случай обрыва.
      subscribe: function (callback) {
        var stopped = false;
        var channel = null;
        var timer = pollMs > 0 ? setInterval(function () { if (!stopped) callback(); }, pollMs) : null;
        client().then(function (c) {
          if (stopped) return;
          channel = c.channel('orders-changes')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, function () { if (!stopped) callback(); })
            .subscribe();
        }).catch(function () { /* без библиотеки остаётся опрос */ });
        return function unsubscribe() {
          stopped = true;
          if (timer) clearInterval(timer);
          if (channel) client().then(function (c) { c.removeChannel(channel); }).catch(function () {});
        };
      }
    };
  }

  function create(config, opts) {
    config = config || {};
    opts = opts || {};
    var live = String(config.supabaseUrl || '').trim() && String(config.supabaseKey || '').trim();
    return live && hasWindow ? SupabaseStore(config, opts) : LocalStore(config, opts);
  }

  /* Ключ попытки заказа (idemKey): один, пока не изменился состав корзины (блюда и количество),
     до успешной отправки или очистки корзины. Правка имени, телефона, комментария, времени ключ не меняет —
     повтор после обрыва сети вернёт тот же номер; изменили состав — это новый заказ с новым ключом.
     storage — sessionStorage вкладки (ключ переживает перезагрузку); недоступен — ключ живёт в памяти. */
  var PENDING_KEY = 'rayan-order-pending';
  function itemsPrint(items) {
    if (!Array.isArray(items)) return null;
    return items.map(function (i) { return String(i && i.id) + ':' + Number(i && i.qty); }).sort().join(',');
  }
  function orderAttempt(storage) {
    var memo = null; // { key, items }
    function read() {
      try {
        var raw = storage && storage.getItem(PENDING_KEY);
        var v = raw ? JSON.parse(raw) : null;
        return v && typeof v.key === 'string' && v.key ? { key: v.key, items: typeof v.items === 'string' ? v.items : null } : null;
      } catch (e) { return null; }
    }
    return {
      // items — позиции корзины [{ id, qty }]; без них ключ не привязан к составу
      key: function (items) {
        var print = itemsPrint(items);
        var cur = read() || memo;
        if (!cur || (print !== null && cur.items !== print)) cur = { key: uuid(), items: print };
        memo = cur;
        try { if (storage) storage.setItem(PENDING_KEY, JSON.stringify(cur)); } catch (e) { /* остаётся в памяти */ }
        return cur.key;
      },
      clear: function () {
        memo = null;
        try { if (storage) storage.removeItem(PENDING_KEY); } catch (e) { /* нечего удалять */ }
      }
    };
  }

  return { create: create, orderAttempt: orderAttempt };
});
