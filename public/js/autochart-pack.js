/* ═══════════════════════════════════════════════════════════════════════════
   autochart-pack.js — the Auto Chart Pack toggle bar of the shared chart drawer (T30, docs/233 §T30).
   <script src="/js/autochart-pack.js"></script>  → window.agAutoPack  (ui-chart.js loads it on first open)

   FIVE SWITCHES, each drawn ONLY from data:
     ribbon      EMA 9 / 21 / 50 / 200   computed HERE from the chart's own closed bars (deterministic:
                                         EMA(n) = c·k + prev·(1−k), k = 2/(n+1), SMA seed over the first n
                                         closes, nothing before that — the same rule as ui-chart.js emaOf)
     trendlines  GET /api/autochart layers=trendlines   (S1, docs/223 — confirmed swings, no repaint)
     fib         GET /api/autochart layers=fib          (S1, docs/223 — the ACTIVE fib of the last final leg)
     zones       supply / demand zones: NO API and NO exact rule in any spec → the switch stays visible but
                 DISABLED, "waiting for S1 API" (MAILBOX request 2026-10-11). Drawn only from the fixture.
                 (/api/highlow/zones is NOT that source: it merges PDH/ORB/CPR/… levels, not supply/demand bases.)
     hlzones    GET /api/highlow/zones?symbol=&day=&at= (S1 T43, docs/222 §8) — High-Low level zones drawn exactly
                 as sent; INFO ONLY badge with the payload's verdict (PF 0.58 vs random 0.57). T56, docs/233 §T56.
                 No zones in the payload → switch disabled "no zones"; 4xx/5xx → "unavailable".
   ?fixture=1 on the host page → bars + trendlines + fib + zones come from /js/fixtures/autochart-pack.json
   and a FIXTURE badge is shown.

   NO LOOK-AHEAD (the no-repaint rule)
     · confirmedSwings(): a swing at bar c exists only once bar c+right has CLOSED (docs/223 §3 rule:
       high[c] strictly above each of the `left` bars before, ≥ each of the `right` bars after).
     · notAfter(): an API / fixture drawing is dropped when its confirmedAt is later than the close of the
       last bar on screen (As-of mode hides later bars, so later drawings go too).
     · fixture anchors are checked against confirmedSwings() of the fixture bars; one that is not a
       confirmed swing is dropped and said.
   Drawings are not signals: INFO ONLY, never a CALL / PUT, never an order.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.agAutoPack = factory(root);
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  /* agCatch: the shared counter (ui-chart.js defines window.agCatch); in node a local counter */
  function agCatch(tag, e, why) {
    var f = root && root.agCatch;
    if (typeof f === 'function') return f(tag, e, why);
    PACK_CATCH[tag] = (PACK_CATCH[tag] || 0) + 1;
    if (!why && typeof console !== 'undefined') console.warn('[caught] ' + tag + ': ' + String((e && e.message) || e));
  }
  var PACK_CATCH = {};

  var KEY = 'ag.autochartPack.v1';
  var PERIODS = [9, 21, 50, 200];
  var SWING = { left: 5, right: 5 };                 // config/autochart.json pivots.left / pivots.right
  var NOTE = 'Drawings are not signals — INFO ONLY, never a CALL / PUT, never an order.';
  var WAIT = 'waiting for S1 API';
  var PACK = [
    { id: 'ribbon', t: 'EMA ribbon', tip: 'EMA 9 / 21 / 50 / 200 computed in the browser from the closed bars on this chart (SMA seed; a period with fewer bars is not drawn)', src: 'browser' },
    { id: 'trendlines', t: 'Trendlines', tip: 'Support / resistance through two CONFIRMED swings, from /api/autochart (S1). Dashed = broken.', src: 'api' },
    { id: 'fib', t: 'Fib', tip: 'Fib retracement / extension of the last FINAL swing leg, from /api/autochart (S1)', src: 'api' },
    { id: 'zones', t: 'Zones', tip: 'Supply / demand zones — no S1 API and no exact rule yet, so nothing is drawn live', src: 'none' },
    { id: 'hlzones', t: 'High-Low zones', tip: 'High-Low level zones (PDH / PDL / PWH / PWL / ORB / CPR / VWAP / OI walls) exactly as /api/highlow/zones (S1, docs/222 §8) sends them — INFO ONLY, the backtest found no edge', src: 'hl' }
  ];
  var IDS = PACK.map(function (p) { return p.id; });

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  /* ── EMA ribbon ─────────────────────────────────────────────────────────── */
  /** ema(bars, n) → [{time, value}] from bar n−1 on (SMA seed of the first n closes, then recursive). */
  function ema(bars, n) {
    var out = [], k = 2 / (n + 1), e = 0, i;
    if (!bars || bars.length < n) return out;
    for (i = 0; i < n; i++) e += bars[i].close;
    e /= n; out.push({ time: bars[n - 1].time, value: e });
    for (i = n; i < bars.length; i++) { e = bars[i].close * k + e * (1 - k); out.push({ time: bars[i].time, value: e }); }
    return out;
  }
  /** ribbon(bars) → { series:{9:[…],21:[…],50:[…],200:[…]}, missing:['EMA 200', …] } */
  function ribbon(bars) {
    var s = {}, miss = [];
    PERIODS.forEach(function (n) { s[n] = ema(bars, n); if (!s[n].length) miss.push('EMA ' + n); });
    return { series: s, missing: miss };
  }

  /* ── confirmed swings (no look-ahead) ───────────────────────────────────── */
  /**
   * confirmedSwings(bars, left, right, upto) → [{ kind:'SWING_HIGH'|'SWING_LOW', idx, time, price, confirmIdx }]
   *   upto = index of the last CLOSED bar that may be used (default: the last bar). A swing at c is returned
   *   only when c + right ≤ upto — its right-side bars have all closed. Adding bars after `upto` never
   *   changes or removes a swing already returned (each test reads bars c−left … c+right only).
   */
  function confirmedSwings(bars, left, right, upto) {
    left = left == null ? SWING.left : left; right = right == null ? SWING.right : right;
    var out = [], last = upto == null ? (bars ? bars.length - 1 : -1) : Math.min(upto, bars.length - 1);
    for (var c = left; c + right <= last; c++) {
      var hi = true, lo = true, j;
      for (j = c - left; j < c; j++) { if (!(bars[c].high > bars[j].high)) hi = false; if (!(bars[c].low < bars[j].low)) lo = false; }
      for (j = c + 1; j <= c + right; j++) { if (!(bars[c].high >= bars[j].high)) hi = false; if (!(bars[c].low <= bars[j].low)) lo = false; }
      if (hi) out.push({ kind: 'SWING_HIGH', idx: c, time: bars[c].time, price: bars[c].high, confirmIdx: c + right });
      if (lo) out.push({ kind: 'SWING_LOW', idx: c, time: bars[c].time, price: bars[c].low, confirmIdx: c + right });
    }
    return out;
  }

  /** notAfter(list, cutMs) → { keep, dropped } — drop drawings confirmed after the last visible close (or with no confirmation time). */
  function notAfter(list, cutMs) {
    var keep = [], dropped = 0;
    (list || []).forEach(function (o) {
      var c = o && (isNum(o.confirmedAt) ? o.confirmedAt : isNum(o.createdAt) ? o.createdAt : null);
      if (c === null || c > cutMs) dropped++; else keep.push(o);
    });
    return { keep: keep, dropped: dropped };
  }

  /**
   * checkFixture(fix, tfSec) → { trendlines, fib, zones, dropped } — every fixture anchor must be a swing that
   * confirmedSwings() finds in the fixture bars, confirmed no later than the drawing's confirmedAt.
   */
  function checkFixture(fix, tfSec) {
    var bars = (fix && fix.bars) || [], sw = confirmedSwings(bars), dropped = [];
    var byT = {}; sw.forEach(function (s) { byT[s.kind + '@' + s.time] = s; });
    var closeMs = function (idx) { return (bars[idx].time + tfSec) * 1000; };
    var isSwing = function (kind, tMs, confMs) {
      var s = byT[kind + '@' + Math.floor(tMs / 1000)];
      return !!s && closeMs(s.confirmIdx) <= confMs;
    };
    var L = (fix && fix.layers) || {};
    var tl = (L.trendlines || []).filter(function (x) {
      var k = x.kind === 'SUPPORT' ? 'SWING_LOW' : 'SWING_HIGH';
      var good = (x.anchors || []).length === 2 && x.anchors.every(function (a) { return isSwing(k, a.t, x.confirmedAt); });
      if (!good) dropped.push(x.id); return good;
    });
    var fib = (L.fib || []).filter(function (x) {
      var up = x.dir === 'UP';
      var good = x.from && x.to && isSwing(up ? 'SWING_LOW' : 'SWING_HIGH', x.from.t, x.confirmedAt) && isSwing(up ? 'SWING_HIGH' : 'SWING_LOW', x.to.t, x.confirmedAt);
      if (!good) dropped.push(x.id); return good;
    });
    var zones = (L.zones || []).filter(function (z) {
      var good = z.base && isNum(z.top) && isNum(z.bottom) && z.top > z.bottom && isSwing(z.kind === 'DEMAND' ? 'SWING_LOW' : 'SWING_HIGH', z.base.t, z.confirmedAt);
      if (!good) dropped.push(z.id); return good;
    });
    return { trendlines: tl, fib: fib, zones: zones, dropped: dropped };
  }

  /* ── which switch can be on ─────────────────────────────────────────────── */
  /** availability({ fixture, api, hl }) → { id: { enabled, why } }  api = true when /api/autochart answered (or not asked yet);
      hl = hlState(/api/highlow/zones answer) — the High-Low switch is enabled only when the payload carries zones */
  function availability(o) {
    o = o || {};
    var out = {};
    PACK.forEach(function (p) {
      if (p.src === 'hl') {
        if (o.fixture) { out[p.id] = { enabled: false, why: 'fixture mode: live High-Low zones are off (synthetic bars)' }; return; }
        var h = o.hl || { state: 'loading', why: 'loading…' };
        out[p.id] = { enabled: h.state === 'ok', why: h.state === 'ok' ? 'from /api/highlow/zones (S1) · INFO ONLY' : h.label || h.why, state: h.state, detail: h.why };
        return;
      }
      if (o.fixture) { out[p.id] = { enabled: true, why: 'FIXTURE — sample data, not live' }; return; }
      if (p.src === 'browser') out[p.id] = { enabled: true, why: 'computed in the browser from the bars on this chart' };
      else if (p.src === 'api') out[p.id] = o.api === false ? { enabled: false, why: WAIT + ' (/api/autochart did not answer)' } : { enabled: true, why: 'from /api/autochart (S1)' };
      else out[p.id] = { enabled: false, why: WAIT };
    });
    return out;
  }

  /** zoneLines(zones, C) → price lines (a zone = its top and bottom edge; LWC v4 has no rectangles) */
  function zoneLines(zones, C, tag) {
    var out = [];
    (zones || []).forEach(function (z) {
      var dem = z.kind === 'DEMAND', color = dem ? C.up : C.down, name = (dem ? 'demand' : 'supply') + ' zone';
      out.push({ price: z.top, color: color, lineWidth: 1, lineStyle: 0, axisLabelVisible: false, title: name + ' top · ' + (tag || 'INFO ONLY') });
      out.push({ price: z.bottom, color: color, lineWidth: 1, lineStyle: 0, axisLabelVisible: false, title: name + ' bottom · ' + (tag || 'INFO ONLY') });
    });
    return out;
  }

  /* ── High-Low zones (T56, /api/highlow/zones — S1 T43, docs/222 §8) ─────────
     Nothing is computed here: the zones, their prices, their confirmedAt and the verdict text all come from
     the payload. The browser only (1) drops a zone confirmed after the last bar shown, (2) turns a zone into
     price lines (lo = hi → one line; lo < hi → its two edges, LWC v4 has no rectangles). */
  /**
   * hlState(resp) → { state:'ok'|'none'|'unavailable'|'loading', label, why }
   *   resp = the getJ() answer ({ ok:false, status, error, code } on 4xx/5xx or no server). null → loading.
   */
  function hlState(resp) {
    if (resp == null) return { state: 'loading', label: 'loading…', why: 'loading…' };
    if (resp.na) return { state: 'none', label: 'no zones', why: resp.na };
    if (resp.ok !== true) {
      var bits = [resp.status ? 'HTTP ' + resp.status : null, resp.code || null, resp.error || null].filter(Boolean);
      return { state: 'unavailable', label: 'unavailable', why: '/api/highlow/zones: ' + (bits.join(' · ') || 'no answer') };
    }
    var z = Array.isArray(resp.zones) ? resp.zones : [];
    if (!z.length) return { state: 'none', label: 'no zones', why: 'the payload has no zones for ' + (resp.symbol || 'this symbol') + (resp.day ? ' on ' + resp.day : '') + (resp.zonesNote ? ' — ' + resp.zonesNote : '') };
    return { state: 'ok', label: '', why: z.length + ' zone(s) for ' + resp.symbol + ' on ' + resp.day + ' as of ' + (resp.asOfIst || '—') };
  }
  /** hlVerdict(resp) → the INFO ONLY badge text, read from the payload (verdict, else the backtest numbers it carries) */
  function hlVerdict(resp) {
    if (resp && typeof resp.verdict === 'string' && resp.verdict) return resp.verdict;
    var b = resp && resp.backtest, u = b && b.ungated, r = b && b.random;
    if (u && isNum(u.pf) && r && isNum(r.pf)) return 'INFO ONLY — backtest PF ' + u.pf + ' vs random ' + r.pf;
    return 'INFO ONLY — the payload carries no backtest verdict';
  }
  /** hlBadgeTitle(resp) → tooltip: backtest source / window / n, from the payload */
  function hlBadgeTitle(resp) {
    var b = (resp && resp.backtest) || {}, u = b.ungated || {}, r = b.random || {};
    return [resp && resp.notASignal, b.reading, (u.n != null ? 'ungated n ' + u.n : null) + (isNum(u.pf) ? ' · PF ' + u.pf : '') + (isNum(r.pf) ? ' · random PF ' + r.pf : ''),
      b.window ? 'window ' + b.window : null, b.source ? 'source ' + b.source : null].filter(Boolean).join(' · ');
  }
  /**
   * hlDrawable(resp, cutMs) → { zones, dropped } — the payload's zones whose confirmedAt ≤ cutMs (the close of the
   *   last bar shown). A zone with no confirmedAt is dropped (no proof it was known). broken counts only when
   *   broken.at ≤ cutMs too.
   */
  function hlDrawable(resp, cutMs) {
    if (!resp || resp.ok !== true) return { zones: [], dropped: 0 };
    var na = notAfter(resp.zones || [], cutMs);
    var zones = na.keep.filter(function (z) { return isNum(z.lo) && isNum(z.hi); }).map(function (z) {
      return { id: z.id, lo: z.lo, hi: z.hi, types: z.types || [], strength: z.strength, confirmedAt: z.confirmedAt,
        broken: z.broken && isNum(z.broken.at) && z.broken.at <= cutMs ? z.broken : null };
    });
    return { zones: zones, dropped: na.dropped + (na.keep.length - zones.length) };
  }
  /** hlLines(zones, color) → one entry per drawn edge { price, color, lineWidth, lineStyle, title }; a single level
      (lo = hi) is dotted, a band's two edges solid, a broken zone dashed. Every title ends "INFO ONLY". */
  function hlLines(zones, color) {
    var out = [];
    (zones || []).forEach(function (z) {
      var name = 'HL ' + (z.types.length ? z.types.join('+') : 'zone ' + z.id) + (z.broken ? ' (broken)' : '');
      var style = z.broken ? 2 : 0, base = { color: color, lineWidth: 1, confirmedAt: z.confirmedAt, zoneId: z.id };
      if (z.lo === z.hi) out.push(Object.assign({ price: z.lo, lineStyle: z.broken ? 2 : 1, title: name + ' · INFO ONLY', label: true }, base));
      else {
        out.push(Object.assign({ price: z.hi, lineStyle: style, title: name + ' top · INFO ONLY', label: true }, base));
        out.push(Object.assign({ price: z.lo, lineStyle: style, title: name + ' bottom · INFO ONLY', label: false }, base));
      }
    });
    return out;
  }
  /**
   * hlSegments(lines, times) → { segs:[{ line, data:[{time, value}] }], notOnBar } — each edge drawn only from the
   *   first bar that OPENS at or after the zone's confirmedAt to the last bar shown (times = bar opens, seconds).
   *   A zone known at 09:15 today is not painted across last week's candles; one confirmed inside the last bar
   *   (no bar opens after it yet) is not drawn and counted in notOnBar.
   */
  function hlSegments(lines, times) {
    var segs = [], notOnBar = {};
    (lines || []).forEach(function (l) {
      var i0 = -1;
      for (var i = 0; i < (times || []).length; i++) { if (times[i] * 1000 >= l.confirmedAt) { i0 = i; break; } }
      if (i0 < 0) { notOnBar[l.zoneId] = 1; return; }
      segs.push({ line: l, data: times.slice(i0).map(function (t) { return { time: t, value: l.price }; }) });
    });
    return { segs: segs, notOnBar: Object.keys(notOnBar).length };
  }

  /**
   * hlLevels(resp) → { asOfDay, lastHeld, source, rows:[{ type, price, knownAtIst, reason }], missing:[{ reason, types[] }] } | null
   *   T146: the day the daily levels come from (sources.daily.previousSession — the last NSE bhav / 1-min session held)
   *   and why each null level is null, both exactly as the payload sends them. A null level with no missing[] entry
   *   gets the reason "no reason sent" (never hidden). Missing reasons are grouped so ORBH + ORBL share one line.
   */
  function hlLevels(resp) {
    if (!resp || resp.ok !== true) return null;
    var d = (resp.sources && resp.sources.daily) || {}, lv = resp.levels || {}, why = {};
    (Array.isArray(resp.missing) ? resp.missing : []).forEach(function (m) { if (m && m.type) why[m.type] = m.reason || 'no reason sent'; });
    var rows = Object.keys(lv).map(function (k) {
      var v = lv[k];
      return v && isNum(v.price) ? { type: k, price: v.price, knownAtIst: v.knownAtIst || null, reason: null }
        : { type: k, price: null, knownAtIst: null, reason: why[k] || 'no reason sent' };
    });
    Object.keys(why).forEach(function (k) { if (!(k in lv)) rows.push({ type: k, price: null, knownAtIst: null, reason: why[k] }); });
    var groups = [], at = {};
    rows.forEach(function (r) {
      if (r.price != null) return;
      if (!(r.reason in at)) { at[r.reason] = groups.length; groups.push({ reason: r.reason, types: [] }); }
      groups[at[r.reason]].types.push(r.type);
    });
    return { asOfDay: d.previousSession || null, lastHeld: d.lastHeld || null, source: d.source || null, rows: rows, missing: groups };
  }
  /** hlLevelsText(resp) → plain text for the drawer foot: "levels as of <day> (<source>) · missing: A, B — reason; …" */
  function hlLevelsText(resp) {
    var L = hlLevels(resp);
    if (!L) return '';
    var t = 'levels as of ' + (L.asOfDay || '—') + (L.source ? ' (' + L.source + ')' : '');
    if (L.lastHeld && L.asOfDay && L.lastHeld !== L.asOfDay) t += ' · newest day held ' + L.lastHeld;
    if (L.missing.length) t += ' · missing: ' + L.missing.map(function (g) { return g.types.join(', ') + ' — ' + g.reason; }).join('; ');
    return t;
  }

  /* ── remembered switches ────────────────────────────────────────────────── */
  function store(st) {
    if (st) return st;
    try { return root && root.localStorage ? root.localStorage : null; } catch (e) { agCatch('autochart-pack.storage', e, 'storage blocked (private window / sandbox): switches work, not remembered'); return null; }
  }
  /** load(st) → { ribbon, trendlines, fib, zones, hlzones } booleans, or null when nothing is stored */
  function load(st) {
    var s = store(st); if (!s) return null;
    try {
      var raw = s.getItem(KEY); if (!raw) return null;
      var j = JSON.parse(raw), out = {};
      IDS.forEach(function (id) { out[id] = j[id] === true; });
      return out;
    } catch (e) { agCatch('autochart-pack.load', e, 'stored switches unreadable: defaults used, next save overwrites them'); return null; }
  }
  function save(state, st) {
    var s = store(st); if (!s) return false;
    var o = {}; IDS.forEach(function (id) { o[id] = !!(state && state[id]); });
    try { s.setItem(KEY, JSON.stringify(o)); return true; } catch (e) { agCatch('autochart-pack.save', e, 'storage full or blocked: this switch is not remembered'); return false; }
  }

  /** the bar's markup (the drawer builds it once) */
  function barHtml(esc) {
    return '<span class="uic-sws"><b class="uic-pack-t" title="Auto Chart Pack (docs/223) — drawing aids from closed candles">Auto pack</b>'
      + PACK.map(function (p) {
        return '<label class="uic-sw" data-p="' + p.id + '" title="' + esc(p.tip) + '"><input type="checkbox" role="switch" value="' + p.id + '"><i aria-hidden="true"></i> ' + esc(p.t) + '<span class="uic-sw-why"></span></label>';
      }).join('') + '</span>'
      + '<span class="uic-pack-lg" id="uicPackLegend"></span>'
      + '<span class="uic-hl-badge" id="uicHlBadge" role="note" hidden></span>'
      + '<span class="uic-pack-note">' + esc(NOTE) + '</span>';
  }
  /** legend for the switches that are on (C = colours) */
  function legendHtml(on, C) {
    var sw = function (c, t, dash) { return '<span><i style="border-top:2px ' + (dash ? 'dashed' : 'solid') + ' ' + c + '"></i>' + t + '</span>'; };
    var out = [];
    if (on.ribbon) out.push(sw(C.e9, 'EMA 9'), sw(C.e21, 'EMA 21'), sw(C.e50, 'EMA 50'), sw(C.e200, 'EMA 200'));
    if (on.trendlines) out.push(sw(C.up, 'support'), sw(C.down, 'resistance'), sw(C.muted || C.down, 'broken', true));
    if (on.fib) out.push(sw(C.amber, 'fib levels', true));
    if (on.zones) out.push(sw(C.up, 'demand zone'), sw(C.down, 'supply zone'));
    if (on.hlzones) out.push(sw(C.hl || C.violet || C.amber, 'High-Low zone edge'), sw(C.hl || C.violet || C.amber, 'High-Low single level / broken', true));
    return out.join('');
  }

  return { KEY: KEY, PACK: PACK, IDS: IDS, PERIODS: PERIODS, SWING: SWING, NOTE: NOTE, WAIT: WAIT,
    ema: ema, ribbon: ribbon, confirmedSwings: confirmedSwings, notAfter: notAfter, checkFixture: checkFixture,
    availability: availability, zoneLines: zoneLines,
    hlState: hlState, hlVerdict: hlVerdict, hlBadgeTitle: hlBadgeTitle, hlDrawable: hlDrawable, hlLines: hlLines, hlSegments: hlSegments, hlLevels: hlLevels, hlLevelsText: hlLevelsText, load: load, save: save, barHtml: barHtml, legendHtml: legendHtml,
    _catch: PACK_CATCH };
});
