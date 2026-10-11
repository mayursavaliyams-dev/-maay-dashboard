/* market-day.js — NSE trading holidays for the pages (02-10-2026: on Gandhi Jayanti the pages said the
   market was open / LIVE because they only looked at the weekday and the clock). One list, served by
   the bot from config/market-holidays.json at /api/market-calendar. Until it loads, every page behaves
   as before (weekday + clock). */
(function () {
  /* agCatch (PERF-DEBT T23): no catch in this file is silent. agCatch(tag, e) counts the failure in
     window.agCatch.counts and console.warns it (first time, then at most once per 10 min per tag: the
     server.js _noteCatch pattern). agCatch(tag, e, why) counts it WITHOUT a console line, only for a
     failure that is expected and harmless; `why` says so in code and is kept with the count. */
  var agCatch = window.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null, warnedAt: 0 });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && (r.n === 1 || Date.now() - r.warnedAt >= 600000) && typeof console !== 'undefined') {
        r.warnedAt = Date.now(); console.warn('[caught] ' + tag + ': ' + r.last + ' (x' + r.n + ')');
      }
    };
    f.counts = {}; window.agCatch = f; return f;
  })();
  if (window.AGMarket) return;
  var M = window.AGMarket = {
    holidays: {}, loaded: false,
    istDay: function () { return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); },
    isHoliday: function (d) { return Object.prototype.hasOwnProperty.call(M.holidays, d || M.istDay()); },
    name: function (d) { return M.holidays[d || M.istDay()] || null; }
  };
  try {
    fetch('/api/market-calendar', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      (j.holidays || []).forEach(function (h) { M.holidays[h.date] = h.name; });
      M.loaded = true;
      try { document.dispatchEvent(new Event('agmarket')); } catch (e) { agCatch('market-day.event', e); }
    }).catch(function () {});
  } catch (e) { agCatch('market-day.fetch', e); }
})();
