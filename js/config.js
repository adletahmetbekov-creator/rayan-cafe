/* Райан · config.js — единственная настройка сайта и админки.
   Ключи пустые → заказы хранятся в этом браузере (локальный режим).
   Вписали Project URL и publishable key из Supabase → заказы идут в базу (инструкция: supabase/README.md).
   Service role / secret key сюда не вписывать никогда. */
(function () {
  'use strict';
  var R = (window.RAYAN = window.RAYAN || {});
  R.config = {
    mode: 'demo',        // 'demo' — плашка «Демо: кафе заказ не получит»; 'live' — настоящие заказы
    supabaseUrl: '',     // https://xxxx.supabase.co
    supabaseKey: '',     // sb_publishable_…
    cafePhone: '+77027931711'
  };
})();
