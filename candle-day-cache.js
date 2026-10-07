'use strict';
/**
 * candle-day-cache — a finished day's candles never change, so they are asked from Dhan once.
 *
 * MEASURED (Data Panel, Saturday 03-10-2026, 3.5 minutes after a start, market shut):
 *   444 calls on the Dhan candle lane. 265 of them (60%) were server.js _dailyCloses →
 *   _chartFetchCandles: 15 PAST days of 1-minute index candles for 3 indices, re-asked every
 *   30 s for a volatility number — and on a Saturday "today" has no candles at all. 104 more
 *   were the EMA scanner warming 5-minute history whose range ends on a non-trading day.
 *
 * THE RULE (every candle request passes here, in dhan-connector, before the rate lane):
 *   a day / range with no trading day in it (weekend,  → empty answer, Dhan is not asked
 *   NSE holiday, or both — e.g. Fri holiday + Sat)
 *   range that ended before today (IST)                 → kept until the process ends
 *   range reaching today, today not a trading day       → kept until 09:00 of the next session
 *   range reaching today, trading day, before 09:14     → kept until 09:14 (nothing traded yet)
 *   range reaching today during / after the session     → not kept (it changes)
 * Only a successful answer is kept — a failure is never cached. Memory only, newest-used kept.
 *
 * 03-10-2026 (measured after the first restart with this file): the 15-day chart walk
 * stopped re-asking (last call 24 s after the start), but its first pass sent 109 calls
 * for 39 distinct days — the same day was asked again while its first answer was still
 * in the queue. dhan-connector now shares one call between identical requests in flight
 * (key()). The EMA warm-up (via dhan-history) asked 2-day ranges made only of the Friday
 * holiday + Saturday, 190+ times: noTradingDayIn() lets dhan-history skip those too.
 */
const IST = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const at = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

function create(opts = {}) {
  const now = opts.now || Date.now;
  const cal = opts.calendar || (() => { try { return require('./market-calendar'); } catch (_) { return null; } })();
  /* a special session (e.g. Diwali Muhurat on a Sunday) counts as a trading day for candles */
  const special = () => { try { return new Set(((cal && cal.list && cal.list().special) || []).map((x) => x.date)); } catch (_) { return new Set(); } };
  const isTrading = (d) => { if (special().has(d)) return true; if (cal && cal.isTradingDay) return cal.isTradingDay(d); const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6; };
  const nextTrading = (d) => { if (cal && cal.nextTradingDay) return cal.nextTradingDay(d); let x = d; do { x = new Date(Date.parse(x + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10); } while (!isTrading(x)); return x; };
  const MAX = opts.maxEntries || 2500;
  const map = new Map();
  const S = { hits: 0, misses: 0, kept: 0, skippedClosedDays: 0, notKept: 0, sharedInFlight: 0 };

  const dayOf = (v) => String(v || '').slice(0, 10);
  const keyOf = (path, b) => [path, b.securityId, b.exchangeSegment, b.instrument, b.interval || '', b.oi ? 1 : 0, b.expiryCode ?? '', b.fromDate, b.toDate].join('|');

  /** until when an answer for this request stays true (ms), or 0 = do not keep */
  function validUntil(b) {
    const t = now(), today = istDay(t), to = dayOf(b.toDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) return 0;
    if (to < today) return Infinity;
    if (!isTrading(today)) return at(nextTrading(today), 9, 0);
    if (t < at(today, 9, 14)) return at(today, 9, 14);
    return 0;
  }
  /** true when no day in [from, to] (both inclusive) is a trading day — nothing to ask for.
      Unknown / odd input, or a range over 62 days, answers false (ask, as before). */
  function noTradingDayIn(from, to) {
    const f = dayOf(from), t = dayOf(to || from);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t) || t < f) return false;
    let d = f;
    for (let i = 0; i <= 62; i++) {
      if (isTrading(d)) return false;
      if (d === t) return true;
      d = new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10);
    }
    return false;
  }
  /** a request whose days are all weekend / holiday: there are no candles to ask for */
  function closedDay(b) {
    if (!noTradingDayIn(b.fromDate, b.toDate)) return false;
    S.skippedClosedDays++; return true;
  }
  /** count a skip made by a caller that used noTradingDayIn() itself (dhan-history) */
  function noteSkip(by) { S.skippedClosedDays++; S.skippedBy = S.skippedBy || {}; S.skippedBy[by] = (S.skippedBy[by] || 0) + 1; }
  function get(path, b) {
    const k = keyOf(path, b), e = map.get(k);
    if (!e) { S.misses++; return null; }
    if (e.until <= now()) { map.delete(k); S.misses++; return null; }
    map.delete(k); map.set(k, e); S.hits++;                          // newest-used last
    return e.v;
  }
  function put(path, b, v) {
    const until = validUntil(b); if (!until) { S.notKept++; return false; }
    const k = keyOf(path, b); map.delete(k); map.set(k, { v, until }); S.kept++;
    while (map.size > MAX) map.delete(map.keys().next().value);
    return true;
  }
  function stats() { return { entries: map.size, max: MAX, ...S, hitRate: S.hits + S.misses ? Math.round((S.hits / (S.hits + S.misses)) * 1000) / 10 : null }; }
  /** one Dhan call for identical requests asked at the same time (the second waits for the first) */
  const flying = new Map();
  function once(path, b, fn) {
    const k = keyOf(path, b);
    if (flying.has(k)) { S.sharedInFlight++; return flying.get(k); }
    const p = Promise.resolve().then(fn).finally(() => flying.delete(k));
    flying.set(k, p); return p;
  }
  return { get, put, closedDay, noTradingDayIn, noteSkip, once, key: keyOf, validUntil, stats, _map: map };
}

let shared = null;
module.exports = { create, shared: () => (shared || (shared = create())) };
