'use strict';
/**
 * event-db/study.js — the 3 and 5 trading-day event study on the UNDERLYING's raw daily closes.
 *
 * Anchor (first eligible session), from the first verified public time (IST):
 *   before 09:15 on a session day      -> SAME_SESSION        baseline = previous session's close
 *   09:15-15:29 on a session day       -> NEXT_FULL_SESSION   baseline = that day's close; the same-day (immediate)
 *                                         move is NOT measurable from daily data and is reported unavailable
 *   15:30 or later, or a non-session day -> NEXT_SESSION      baseline = last close at or before the event
 *   no usable time                     -> TIME_UNCERTAIN (kept, outside the clean denominator)
 *
 * Three measures, stored separately and never merged:
 *   strict : every close is above (UP) / below (DOWN) the close before it, else MIXED
 *   side   : every close is above (ALL_ABOVE) / below (ALL_BELOW) the baseline close, else MIXED
 *   net    : sign of the final 3-day / 5-day return only
 *
 * A move after an event is not evidence the event caused it. Nothing here predicts anything.
 */
const { tx, nowIst, istDay, istMinutes, sha256 } = require('./db');

const RULES = Object.freeze({
  name: 'underlying-3-5-day', version: 1, horizons: [3, 5], sessionOpenMin: 9 * 60 + 15, sessionCloseMin: 15 * 60 + 30,
  priceSourceOrder: ['NSE_BHAV', 'DHAN_DAILY'], minSampleForMedian: 10, overlap: 'another event of the same symbol anchored inside the window',
});
const CLEAN = new Set(['COMPLETE_5', 'COMPLETE_3']);

function calcId(db, rules = RULES) {
  const json = JSON.stringify(rules);
  const sha = sha256(json);
  const had = db.prepare('SELECT calc_id FROM calc_version WHERE rules_sha256 = ?').get(sha);
  if (had) return had.calc_id;
  return Number(db.prepare('INSERT INTO calc_version (name, rules_json, rules_sha256, created_at) VALUES (?, ?, ?, ?)').run(rules.name, json, sha, nowIst()).lastInsertRowid);
}

/** days: sorted array of session dates. Returns { rule, session, preDate } or { status, reason }. */
function anchor(firstPublicAt, days, rules = RULES) {
  const day = istDay(firstPublicAt), min = istMinutes(firstPublicAt);
  if (!day || min == null) return { status: 'TIME_UNCERTAIN', reason: 'first public time not established' };
  if (!days.length) return { status: 'MISSING_PRICE', reason: 'no trading calendar held' };
  if (day < days[0]) return { status: 'MISSING_PRICE', reason: 'event is before the first session held' };
  const idx = days.indexOf(day);
  const nextAfter = (d) => days.find((x) => x > d) || null;
  const lastAtOrBefore = (d) => { let r = null; for (const x of days) { if (x <= d) r = x; else break; } return r; };
  if (idx >= 0 && min < rules.sessionOpenMin) {
    if (idx === 0) return { status: 'MISSING_PRICE', reason: 'no session before the event day is held' };
    return { rule: 'SAME_SESSION', session: day, preDate: days[idx - 1] };
  }
  const rule = idx >= 0 && min < rules.sessionCloseMin ? 'NEXT_FULL_SESSION' : 'NEXT_SESSION';
  const session = nextAfter(day);
  const preDate = lastAtOrBefore(day);
  if (!session) return { status: 'IMMATURE', reason: 'the first eligible session has not happened yet', rule };
  if (!preDate) return { status: 'MISSING_PRICE', reason: 'no session at or before the event is held', rule };
  return { rule, session, preDate };
}

/** pure maths. closes: the n closes after the baseline, in order. */
function measure(pre, closes) {
  const n = closes.length;
  let up = 0, down = 0, above = 0, below = 0, prev = pre;
  for (const c of closes) {
    if (c > prev) up++; else if (c < prev) down++;
    if (c > pre) above++; else if (c < pre) below++;
    prev = c;
  }
  const ret = ((closes[n - 1] / pre) - 1) * 100;
  return {
    ret: Math.round(ret * 10000) / 10000,
    strict: up === n ? 'UP' : down === n ? 'DOWN' : 'MIXED',
    side: above === n ? 'ALL_ABOVE' : below === n ? 'ALL_BELOW' : 'MIXED',
    net: ret > 0 ? 'UP' : ret < 0 ? 'DOWN' : 'FLAT',
  };
}

function closeOn(db, symbolIdValue, date, rules) {
  const rows = db.prepare('SELECT close, source FROM price_daily WHERE symbol_id = ? AND trade_date = ?').all(symbolIdValue, date);
  if (!rows.length) return null;
  rows.sort((a, b) => { const ia = rules.priceSourceOrder.indexOf(a.source), ib = rules.priceSourceOrder.indexOf(b.source); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
  return Number.isFinite(rows[0].close) && rows[0].close > 0 ? rows[0].close : null;
}

/** compute (or recompute) one event under one rule version. The row for another rule version is untouched. */
function computeEvent(db, eventId, rules = RULES) {
  const ev = db.prepare('SELECT event_id, symbol_id, first_public_at FROM event WHERE event_id = ?').get(eventId);
  if (!ev) throw new Error('no such event ' + eventId);
  const cid = calcId(db, rules);
  const days = db.prepare('SELECT trade_date FROM trading_day ORDER BY trade_date').all().map((r) => r.trade_date);
  const out = { status: null, exclusion_reason: null, anchor_rule: null, anchor_session: null, pre_close_date: null, pre_close: null,
    closes_json: null, ret3: null, ret5: null, strict3: null, strict5: null, side3: null, side5: null, net3: null, net5: null };
  const a = anchor(ev.first_public_at, days, rules);
  out.anchor_rule = a.rule || null;
  if (a.status) { out.status = a.status; out.exclusion_reason = a.reason; return save(db, eventId, cid, out); }
  out.anchor_session = a.session; out.pre_close_date = a.preDate;
  const i0 = days.indexOf(a.session);
  /* A session later than the newest close held for ANY symbol has simply not been loaded yet (immature);
     a session at or before it with no close for THIS symbol is a real gap (missing price). */
  const lastHeld = (db.prepare('SELECT MAX(trade_date) AS d FROM price_daily').get() || {}).d || '';
  const window = days.slice(i0, i0 + 5).filter((d) => d <= lastHeld);
  const pre = closeOn(db, ev.symbol_id, a.preDate, rules);
  if (pre == null) { out.status = 'MISSING_PRICE'; out.exclusion_reason = `no close for the baseline day ${a.preDate}`; return save(db, eventId, cid, out); }
  out.pre_close = pre;
  const closes = [];
  for (const d of window) { const c = closeOn(db, ev.symbol_id, d, rules); if (c == null) break; closes.push({ date: d, close: c }); }
  out.closes_json = JSON.stringify(closes);
  const missingInside = closes.length < window.length;       // a session exists in the calendar but has no close
  if (closes.length >= 3) { const m = measure(pre, closes.slice(0, 3).map((x) => x.close)); out.ret3 = m.ret; out.strict3 = m.strict; out.side3 = m.side; out.net3 = m.net; }
  if (closes.length >= 5) { const m = measure(pre, closes.map((x) => x.close)); out.ret5 = m.ret; out.strict5 = m.strict; out.side5 = m.side; out.net5 = m.net; }
  if (missingInside) { out.status = 'MISSING_PRICE'; out.exclusion_reason = `no close for session ${window[closes.length]}`; }
  else if (closes.length >= 5) out.status = 'COMPLETE_5';
  else if (closes.length >= 3) { out.status = 'COMPLETE_3'; out.exclusion_reason = '5-day window not finished yet'; }
  else { out.status = 'IMMATURE'; out.exclusion_reason = `only ${closes.length} of 3 sessions have happened`; }

  if (CLEAN.has(out.status)) {
    const last = closes[closes.length - 1].date;
    const ca = db.prepare(`SELECT kind, ex_date, reviewed, price_factor FROM corporate_action
      WHERE symbol_id = ? AND ex_date > ? AND ex_date <= ? AND NOT (reviewed = 1 AND price_factor = 1)
      ORDER BY ex_date`).all(ev.symbol_id, a.preDate, last);   /* reviewed + factor 1 = "checked: a real move, not an action" */
    if (ca.length) { out.status = 'CORP_ACTION'; out.exclusion_reason = `${ca[0].kind} ex-date ${ca[0].ex_date} inside the window; raw closes are not comparable`; }
  }
  if (CLEAN.has(out.status)) {
    const last = closes[closes.length - 1].date;
    const others = db.prepare('SELECT event_id, first_public_at, parent_event_id FROM event WHERE symbol_id = ? AND event_id != ?').all(ev.symbol_id, eventId);
    /* symmetric: an event anchored up to 4 sessions EARLIER is still inside its own 5-day window when ours starts */
    const from = days[Math.max(0, i0 - 4)];
    const hit = others.find((o) => { const x = anchor(o.first_public_at, days, rules); return x.session && x.session >= from && x.session <= last; });
    if (hit) { out.status = 'OVERLAP'; out.exclusion_reason = `event ${hit.event_id} of the same symbol is anchored within 5 sessions`; }
  }
  return save(db, eventId, cid, out);
}

function save(db, eventId, cid, o) {
  db.prepare(`INSERT INTO study_result (event_id, calc_id, computed_at, status, exclusion_reason, anchor_rule, anchor_session, pre_close_date,
      pre_close, closes_json, ret3, ret5, strict3, strict5, side3, side5, net3, net5)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (event_id, calc_id) DO UPDATE SET computed_at = excluded.computed_at, status = excluded.status,
      exclusion_reason = excluded.exclusion_reason, anchor_rule = excluded.anchor_rule, anchor_session = excluded.anchor_session,
      pre_close_date = excluded.pre_close_date, pre_close = excluded.pre_close, closes_json = excluded.closes_json,
      ret3 = excluded.ret3, ret5 = excluded.ret5, strict3 = excluded.strict3, strict5 = excluded.strict5,
      side3 = excluded.side3, side5 = excluded.side5, net3 = excluded.net3, net5 = excluded.net5`)
    .run(eventId, cid, nowIst(), o.status, o.exclusion_reason, o.anchor_rule, o.anchor_session, o.pre_close_date, o.pre_close, o.closes_json,
      o.ret3, o.ret5, o.strict3, o.strict5, o.side3, o.side5, o.net3, o.net5);
  return { eventId, calcId: cid, ...o };
}

function computeAll(db, rules = RULES) {
  const ids = db.prepare('SELECT event_id FROM event ORDER BY event_id').all().map((r) => r.event_id);
  const by = {};
  tx(db, () => { for (const id of ids) { const r = computeEvent(db, id, rules); by[r.status] = (by[r.status] || 0) + 1; } });
  return { events: ids.length, byStatus: by };
}

const median = (xs) => { const s = xs.slice().sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** per-symbol card. Overlap / corporate-action / uncertain rows are counted as excluded, not dropped. */
function summary(db, symbol, rules = RULES) {
  const cid = calcId(db, rules);
  const rows = db.prepare(`SELECT r.* FROM study_result r JOIN event e ON e.event_id = r.event_id JOIN symbol s ON s.symbol_id = e.symbol_id
    WHERE s.nse_symbol = ? AND r.calc_id = ?`).all(String(symbol).toUpperCase(), cid);
  const detected = db.prepare('SELECT COUNT(*) AS n FROM event e JOIN symbol s ON s.symbol_id = e.symbol_id WHERE s.nse_symbol = ?').get(String(symbol).toUpperCase()).n;
  const side = (h) => {
    const ok = rows.filter((r) => (h === 3 ? CLEAN.has(r.status) : r.status === 'COMPLETE_5') && r['ret' + h] != null);
    const c = (k, v) => ok.filter((r) => r[k + h] === v).length;
    const rets = ok.map((r) => r['ret' + h]);
    return {
      eligible: ok.length,
      strict: { UP: c('strict', 'UP'), DOWN: c('strict', 'DOWN'), MIXED: c('strict', 'MIXED') },
      side: { ALL_ABOVE: c('side', 'ALL_ABOVE'), ALL_BELOW: c('side', 'ALL_BELOW'), MIXED: c('side', 'MIXED') },
      net: { UP: c('net', 'UP'), DOWN: c('net', 'DOWN'), FLAT: c('net', 'FLAT') },
      medianRet: ok.length >= rules.minSampleForMedian ? Math.round(median(rets) * 10000) / 10000 : null,
      sampleNote: ok.length >= rules.minSampleForMedian ? null : `unreliable: only ${ok.length} eligible events (needs ${rules.minSampleForMedian})`,
    };
  };
  const excluded = {};
  for (const r of rows) if (!CLEAN.has(r.status)) excluded[r.status] = (excluded[r.status] || 0) + 1;
  return { symbol: String(symbol).toUpperCase(), detected, computed: rows.length, excluded, d3: side(3), d5: side(5),
    note: 'underlying raw closes; score/move is descriptive, not a probability or a forecast' };
}

module.exports = { RULES, anchor, measure, computeEvent, computeAll, summary, calcId };
