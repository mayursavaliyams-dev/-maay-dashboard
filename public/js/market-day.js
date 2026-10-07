/* market-day.js — NSE trading holidays for the pages (02-10-2026: on Gandhi Jayanti the pages said the
   market was open / LIVE because they only looked at the weekday and the clock). One list, served by
   the bot from config/market-holidays.json at /api/market-calendar. Until it loads, every page behaves
   as before (weekday + clock). */
(function () {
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
      try { document.dispatchEvent(new Event('agmarket')); } catch (_) {}
    }).catch(function () {});
  } catch (_) {}
})();
