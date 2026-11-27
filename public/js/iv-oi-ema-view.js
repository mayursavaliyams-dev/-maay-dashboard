/* ═══════════════════════════════════════════════════════════════════════════
   iv-oi-ema-view — the page script of /iv-oi-ema.html (docs/212).

   THE DASHBOARD RULE: this file visualises. Every score, gate, side, potential
   multiple, lot, ₹ figure and flag arrives computed from /api/iv-oi-ema/*; the
   page only formats, filters, sorts and draws. It never places an order — there
   is no order button anywhere on the page.

   DEEP LINK: /iv-oi-ema.html?symbol=SBIN&tf=5&at=<epoch seconds of the candle's
   open> opens the chart on exactly that candle (the server picks the candle
   whose [open, open+tf) contains `at` — iv-oi-ema.js focusIndex).
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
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
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  /* T302 Dhan news 📰 chip (js/news-chip.js, loaded by rail.js); '' when absent (node tests, no snapshot, no fresh news) */
  var dhanNews = function (sym) { var g = typeof window !== 'undefined' ? window : null; return g && g.agNews && typeof g.agNews.chip === 'function' ? (g.agNews.chip(sym) || '') : ''; };
  var ok = function (v) { return v !== null && v !== undefined && isFinite(v); };
  var f = function (v, d) { return ok(v) ? Number(v).toFixed(d == null ? 2 : d) : '—'; };
  var sg = function (v, d) { return ok(v) ? (v > 0 ? '+' : '') + Number(v).toFixed(d == null ? 2 : d) : '—'; };
  var inr = function (v) { return ok(v) ? '₹' + Math.round(v).toLocaleString('en-IN') : '—'; };
  var cls = function (v) { return !ok(v) ? 'mut' : v > 0 ? 'up' : v < 0 ? 'dn' : 'mut'; };
  var IST = 19800;
  var istHM = function (sec) { return new Date((sec + IST) * 1000).toISOString().slice(11, 16); };
  var istDT = function (sec) { return new Date((sec + IST) * 1000).toISOString().slice(5, 16).replace('T', ' '); };
  /* T173: every option contract is named like Dhan's chart search ("NIFTY 28 OCT 2026 CE 24850.00") through
     window.agContract (/js/contract-name.js). The board rows carry underlying / expiry / type / strike next to the
     backend's short `contract` string ("NIFTY 22350 PE"); when a row lacks strike / type the string is split for
     them (never for an expiry — a missing expiry shows "(expiry unknown)"). Without the formatter: the old text. */
  function ctrObj(r) {
    if (!r) return {};
    if (r.contractName) return { contractName: r.contractName };
    var o = { symbol: r.underlying || r.symbol || r.sym, expiry: r.expiry, type: r.type, strike: r.strike };
    var p = typeof r.contract === 'string' ? r.contract.trim().split(/\s+/) : null;
    if (p && p.length >= 3 && (o.strike == null || !/^(CE|PE)$/.test(String(o.type || '')))) {
      if (o.strike == null) o.strike = p[p.length - 2];
      if (!/^(CE|PE)$/.test(String(o.type || ''))) o.type = p[p.length - 1];
      if (!o.symbol) o.symbol = p.slice(0, -2).join(' ');
    }
    return o;
  }
  function ctrText(o, fb) { return window.agContract ? agContract.text(o) : (fb == null ? '' : String(fb)); }
  function ctrHtml(o, opts, fb) { return window.agContract ? agContract.html(o, opts) : esc(fb == null ? '' : fb); }

  var TAB = 'stocks', TABLE = null, BOARD = {}, SORT = { k: null, dir: -1 }, LOADED_AT = 0;

  /* ── the main table: spec §5 columns, in order ─────────────────────────── */
  /* trust chips come from the shared kit (/js/ui-kit.js, docs/230) — same words, same meaning */
  function chip(side) { return UIKit.sideChip(side); }
  function scoreCell(r) {
    var s = r.score;
    return UIKit.scoreChip(s.shown, 10, s.sign, s.parts.map(function (p) { return p.key + ' ' + (p.has ? (p.points > 0 ? '+' : '') + p.points : '—'); }).join(' · '));
  }
  function potCell(r) { var p = r.potential && r.potential.atm; if (!p) return '—'; return (ok(p.px1) ? f(p.px1, 2) + 'X' : '—') + ' <span class="mut">/ ' + (ok(p.px2) ? f(p.px2, 2) + 'X' : '—') + '</span>'; }
  function probCell(r) {
    var p = r.potential && r.potential.atm; if (!p) return '—';
    var m = p.measured || {}, mt = m.measured && enoughN(m.n) ? ' <span class="chip info" title="MEASURED in the bot\'s own recorded days, bucket ' + esc(m.key) + ' (n=' + m.n + ', ' + m.days + ' days)">2X ' + f(100 * m.p2, 1) + '% n=' + m.n + '</span>' : '';
    return '<span title="' + esc(p.probLabel) + '">' + f(p.prob, 2) + ' <span class="mut">approx</span></span>' + mt;
  }
  function legPrem(r) { var a = r.legs.atm, o = r.legs.otm1 || {}; return '<span title="' + esc(ctrText({ symbol: r.symbol, expiry: a.expiry || r.expiry, type: a.type, strike: a.strike }, ['ATM', a.strike, a.type].join(' '))) + ' (ATM) · bid ' + f(a.bid) + ' / ask ' + f(a.ask) + ' · spread ' + f(a.spreadPct, 1) + '%">' + f(a.premium) + '</span> <span class="mut">/ ' + f(o.premium) + '</span>'; }
  function plan(r) { return (r.legs && r.legs.atm && r.legs.atm.plan) || {}; }
  function flags(r) {
    return (r.flags || []).map(function (x) {
      /* the trust states get the shared badge (text unchanged); other flags stay page chips */
      var k = /^LOTTERY/.test(x) ? 'lottery' : /^NEWS AGAINST/.test(x) ? 'news_against' : /^CAPITAL TOO LOW/.test(x) ? 'capital_low' : /^STALE/.test(x) ? 'stale' : null;
      if (k) return UIKit.badge(k, x);
      var c = /CANDIDATE|candidate/.test(x) ? 'info' : /IV TOO HIGH|CAPITAL/.test(x) ? 'warn' : '';
      return '<span class="chip ' + c + '">' + esc(x) + '</span>';
    }).join('');
  }
  var COLS = [
    ['Time', function (r) { return r.time; }, function (r) { return esc(r.time); }, 'l'],
    ['Symbol', function (r) { return r.symbol; }, function (r) { return esc(r.symbol) + (r.kind === 'index' ? ' <span class="chip info">INDEX</span>' : dhanNews(r.symbol)); }, 'sym click', 'sym'],
    ['Side', function (r) { return r.side; }, function (r) { return chip(r.side); }, 'side'],
    ['Score x/10 ±', function (r) { return r.score.shown * (r.score.sign === '−' ? -1 : 1); }, scoreCell, ''],
    ['Raw /15', function (r) { return r.score.raw; }, function (r) { return r.score.raw + '/' + r.score.rawMax + ' <span class="mut">(' + r.score.has + '/' + r.score.of + ' data)</span>'; }, ''],
    ['EMA Cross', function (r) { return r.ema.cross; }, function (r) { return r.ema.cross ? '<span class="' + (r.ema.cross.indexOf('BULL') === 0 ? 'up' : 'dn') + '" title="' + esc(r.ema.why || '') + '">' + (r.ema.cross.indexOf('BULL') === 0 ? '▲ ' : '▼ ') + esc(r.ema.cross) + (r.ema.valid ? ' ✓' : '') + '</span>' : '—'; }, 'l click', 'cross'],
    ['Cross Time', function (r) { return r.ema.crossTime; }, function (r) { return esc(r.ema.crossTime || '—'); }, ''],
    ['Cross Price', function (r) { return r.ema.crossPrice; }, function (r) { return f(r.ema.crossPrice); }, ''],
    ['Bars Since', function (r) { return r.ema.barsSince; }, function (r) { return ok(r.ema.barsSince) ? r.ema.barsSince : '—'; }, ''],
    ['% Since Cross', function (r) { return r.ema.sinceCrossPct; }, function (r) { return '<span class="' + cls(r.ema.sinceCrossPct) + '">' + sg(r.ema.sinceCrossPct) + '</span>'; }, ''],
    ['IV Now', function (r) { return r.iv.now; }, function (r) { return '<span title="' + esc(r.iv.src || '') + '">' + f(r.iv.now) + '</span>'; }, ''],
    ['IV Δ Open', function (r) { return r.iv.dOpen; }, function (r) { return '<span class="' + cls(r.iv.dOpen) + '">' + sg(r.iv.dOpen) + '</span>'; }, ''],
    ['IV vs 7D', function (r) { return r.iv.vs7; }, function (r) { return '<span class="' + cls(r.iv.vs7) + '" title="7-day avg ' + f(r.iv.avg7) + '">' + sg(r.iv.vs7) + '</span>'; }, ''],
    ['IV %ile', function (r) { return r.iv.pct; }, function (r) { return ivPctCell(r.iv); }, ''],
    ['OI Buildup', function (r) { return r.oi.buildup; }, function (r) { return '<span title="' + esc(r.oi.window || '') + '">' + esc(r.oi.buildup ? r.oi.buildup.split(' (')[0] : '—') + '</span>'; }, 'l'],
    ['OI Δ 15m', function (r) { return r.oi.d15Pct; }, function (r) { return '<span class="' + cls(r.oi.d15Pct) + '">' + sg(r.oi.d15Pct) + (ok(r.oi.d15Pct) ? '%' : '') + '</span>'; }, ''],
    ['PCR', function (r) { return r.oi.pcr; }, function (r) { return f(r.oi.pcr); }, ''],
    ['Vol x', function (r) { return r.volX; }, function (r) { return f(r.volX, 1); }, ''],
    ['VWAP', function (r) { return r.vwap.side; }, function (r) { return r.vwap.side ? '<span class="' + (r.vwap.side === 'above' ? 'up' : 'dn') + '" title="VWAP ' + f(r.vwap.value) + '">' + r.vwap.side + '</span>' : '—'; }, ''],
    ['NIFTY', function (r) { return r.nifty.effect; }, function (r) { return r.nifty.side ? esc(r.nifty.side) + (ok(r.nifty.effect) ? ' <span class="' + cls(r.nifty.effect) + '">' + sg(r.nifty.effect, 0) + '</span>' : '') : '—'; }, ''],
    ['Sector', function (r) { return r.sector.index || mapSector(r.symbol); }, sectorCell, ''],
    ['RS %', function (r) { return r.rsPct; }, function (r) { return '<span class="' + cls(r.rsPct) + '">' + sg(r.rsPct) + '</span>'; }, ''],
    ['Opt Flow', function (r) { return r.optFlow.ok; }, function (r) { return r.optFlow.ok === null ? '<span class="mut" title="' + esc(r.optFlow.why || '') + '">—</span>' : '<span title="' + esc(r.optFlow.why || '') + '">' + (r.optFlow.ok ? '✓' : '✗') + '</span>'; }, ''],
    ['Room %', function (r) { return r.roomPct; }, function (r) { return f(r.roomPct); }, ''],
    ['Exp Move %', function (r) { return r.expMove.pct; }, function (r) { return '<span title="' + esc((r.expMove.capped ? 'capped by daily ATR · ' : '') + 'ATR15 ' + f(r.expMove.atr15) + ' · daily ATR ' + f(r.expMove.atrDaily)) + '">' + f(r.expMove.pct) + '</span>'; }, ''],
    ['BE Move %', function (r) { return r.beMove.pct; }, function (r) { return f(r.beMove.pct); }, ''],
    ['Theta ₹/hr', function (r) { return r.thetaRsHr; }, function (r) { return '<span class="dn">' + (ok(r.thetaRsHr) ? Math.round(r.thetaRsHr) : '—') + '</span>'; }, ''],
    ['Potential X', function (r) { return r.potential.atm ? r.potential.atm.px1 : null; }, potCell, ''],
    ['Prob', function (r) { return r.potential.atm ? r.potential.atm.prob : null; }, probCell, ''],
    ['Mismatch', function (r) { return r.mismatch ? r.mismatch.title : null; }, function (r) { return r.mismatch ? '<span title="' + esc(r.mismatch.hm) + '">' + esc(r.mismatch.title) + '</span>' : '—'; }, 'l'],
    ['ATM/OTM1 Premium', function (r) { return r.legs.atm.premium; }, legPrem, ''],
    /* Lot: only the backend's r.lot (instrument registry / NSE lot file) — the page never assumes a lot size */
    ['Lot', function (r) { return r.lot; }, function (r) { return ok(r.lot) ? '<span title="' + esc(r.lotSrc || '') + '">' + r.lot + '</span>' : '<span class="mut" title="' + esc('no lot from ' + (r.lotSrc || 'the server') + ' — the page never assumes one') + '">—</span>'; }, ''],
    ['1-Lot ₹', function (r) { return plan(r).oneLot; }, function (r) { return inr(plan(r).oneLot); }, ''],
    ['Lots', function (r) { return plan(r).lots; }, function (r) { var p = plan(r); return p.capitalTooLow ? UIKit.badge('capital_low') : (ok(p.lots) ? p.lots : '—'); }, ''],
    ['SL/Target', function (r) { return plan(r).sl; }, function (r) { var p = plan(r); return f(p.sl) + ' / ' + f(p.target); }, ''],
    ['Loss/Profit ₹', function (r) { return plan(r).profitRs; }, function (r) { var p = plan(r); return '<span class="dn">' + inr(p.lossRs) + '</span> / <span class="up">' + inr(p.profitRs) + '</span>'; }, ''],
    ['News ±', function (r) { return r.news ? r.news.score : null; }, function (r) { return r.news ? '<span class="' + (r.news.sign > 0 ? 'up' : r.news.sign < 0 ? 'dn' : 'mut') + '" title="' + esc(r.news.title || '') + '">' + f(r.news.score, 1) + ' ' + (r.news.sign > 0 ? '+' : r.news.sign < 0 ? '−' : '') + '</span>' : '—'; }, ''],
    ['Flags', function (r) { return (r.flags || []).join(','); }, flags, 'l'],
  ];
  /* T104 (docs/233 "T104 iv-oi-ema columns"): the payload field behind each spec column. A field ABSENT from the
     row (key not sent at all — not null) renders "—" with MISSING_TIP; null keeps the column's own "—" + reason.
     Gap check 2026-10-12 10:4x vs the live /api/iv-oi-ema/table: all 38 fields present (0 missing). */
  var MISSING_TIP = 'not provided by the server yet';
  /* T123 Sector fallback (docs/233 "T123 Sector from NSE"): /data/sector-map.json is the NSE "Industry" column of the
     NSE Indices constituent lists (Nifty Total Market + Nifty 500), copied exactly as published, with source + asOf.
     The backend value ALWAYS wins; the map is used only when r.sector.index is null, shown with an "NSE" tag; a symbol
     in neither shows "—" with the backend's reason. The page invents no sector name. */
  /* T172: IV %ile — pct as sent. A null pct says "short" ONLY when the backend's own counts say so
     (pctDays < pctMinDays); no live IV reading now (iv.now null) → "n/a"; anything else → "—". The backend's
     iv.history text is always in the tooltip as sent; a null day count is "—", never 0.
     (Live 2026-10-13: FINNIFTY/MIDCPNIFTY pct null, 93/20 days, iv.now null — the old cell said "short 93/20d".)
     T149: "n/a" also shows the server's iv.history reason in the cell ("n/a — <reason>", as sent, wraps), so the
     INDEX tab has no blank-looking row (live 2026-10-19: FINNIFTY / MIDCPNIFTY "no live IV now (no chain captured; …)"). */
  function ivPctCell(iv) {
    iv = iv || {};
    if (ok(iv.pct)) return f(iv.pct, 0);
    var hasD = ok(iv.pctDays), hasM = ok(iv.pctMinDays);
    var days = (hasD ? iv.pctDays : '—') + ' of ' + (hasM ? iv.pctMinDays : '—') + ' days needed';
    var server = iv.history ? ' · server: ' + iv.history : '';
    if (hasD && hasM && iv.pctDays < iv.pctMinDays) return '<span class="mut" title="' + esc('IV history short (needs ' + iv.pctMinDays + ' days, has ' + iv.pctDays + ')' + server) + '">short ' + iv.pctDays + '/' + iv.pctMinDays + 'd</span>';
    if (iv.now === null) return '<span class="mut" title="' + esc('no live IV reading now (IV Now is empty), so no percentile · history ' + days + server) + '">n/a</span>' +
      (typeof iv.history === 'string' && iv.history ? '<span class="mut t149-why"> — ' + esc(iv.history) + '</span>' : '');
    return '<span class="mut" title="' + esc('percentile not sent · history ' + days + server) + '">—</span>';
  }

  var SECTOR_MAP = null;
  function mapSector(sym) { return SECTOR_MAP && SECTOR_MAP.map && Object.prototype.hasOwnProperty.call(SECTOR_MAP.map, sym) ? SECTOR_MAP.map[sym] : null; }
  function sectorCell(r) {
    var s = r.sector || {};
    if (s.index) return esc(s.index) + ' ' + esc(s.side || '—');
    var m = mapSector(r.symbol);
    if (m) return '<span class="t123-sec" title="' + esc('Industry from NSE Indices list, as of ' + (SECTOR_MAP.asOf || '—') + ' — backend sent none') + '">' + esc(m) + ' <span class="chip info">NSE</span></span>';
    return '<span class="mut" title="' + esc(s.why || '') + '">—</span>';
  }
  function setSectorMap(d) { SECTOR_MAP = d && d.map && typeof d.map === 'object' ? d : null; }
  var PATH = {
    'Time': 'time', 'Symbol': 'symbol', 'Side': 'side', 'Score x/10 ±': 'score.shown', 'Raw /15': 'score.raw',
    'EMA Cross': 'ema.cross', 'Cross Time': 'ema.crossTime', 'Cross Price': 'ema.crossPrice', 'Bars Since': 'ema.barsSince', '% Since Cross': 'ema.sinceCrossPct',
    'IV Now': 'iv.now', 'IV Δ Open': 'iv.dOpen', 'IV vs 7D': 'iv.vs7', 'IV %ile': 'iv.pct', 'OI Buildup': 'oi.buildup', 'OI Δ 15m': 'oi.d15Pct', 'PCR': 'oi.pcr',
    'Vol x': 'volX', 'VWAP': 'vwap.side', 'NIFTY': 'nifty.side', 'Sector': 'sector.index', 'RS %': 'rsPct', 'Opt Flow': 'optFlow.ok', 'Room %': 'roomPct',
    'Exp Move %': 'expMove.pct', 'BE Move %': 'beMove.pct', 'Theta ₹/hr': 'thetaRsHr', 'Potential X': 'potential.atm', 'Prob': 'potential.atm',
    'Mismatch': 'mismatch', 'ATM/OTM1 Premium': 'legs.atm', 'Lot': 'lot', '1-Lot ₹': 'legs.atm.plan.oneLot', 'Lots': 'legs.atm.plan.lots',
    'SL/Target': 'legs.atm.plan.sl', 'Loss/Profit ₹': 'legs.atm.plan.lossRs', 'News ±': 'news', 'Flags': 'flags'
  };
  function field(r, p) { var o = r; p.split('.').forEach(function (k) { o = o === null || o === undefined ? undefined : o[k]; }); return o; }
  function sent(r, label) { var p = PATH[label]; return !p || field(r, p) !== undefined; }
  function missCell() { return '<span class="mut miss" title="' + esc(MISSING_TIP) + '">—</span>'; }
  function cellHtml(c, r) { return sent(r, c[0]) ? c[2](r) : missCell(); }
  function cellVal(c, r) { return sent(r, c[0]) ? c[1](r) : null; }
  /* T104 column picker (UIKit.table "Columns", remembered per viewer in localStorage by ui-table.js, try/catch):
     the readable default keeps 17 of the 38 columns; every column stays one tick away. Phone cards: Symbol · Score ·
     Side + EMA Cross · IV Now · Potential X (all in the default set), the chevron unfolds the visible rest. */
  var DEFAULT_HIDDEN = ['Raw /15', 'Cross Price', 'Bars Since', 'IV Δ Open', 'IV vs 7D', 'OI Δ 15m', 'PCR', 'Vol x', 'VWAP', 'NIFTY', 'Sector', 'RS %',
    'Opt Flow', 'Room %', 'Theta ₹/hr', 'Prob', 'Mismatch', 'Lots', 'SL/Target', 'Loss/Profit ₹', 'News ±'];

  /* ── loading ───────────────────────────────────────────────────────────── */
  function getJson(u) { return fetch(u, { cache: 'no-store' }).then(function (r) { return r.json(); }); }
  /* T70: the stale limit is alerts.stale_after_min (config/option-system.json, via /api/option-system — the table
     does not carry it yet: MAILBOX T70 API request). Until it loads, the spec's 5 min, labelled as such. */
  var STALE_MIN = 5, STALE_SRC = 'spec default 5 min (config not loaded)';
  /* T103: stats.min_samples_for_pct — a measured % with fewer samples shows "—" (spec §1E: n < 30 → not enough data) */
  var MIN_N = 30;
  getJson('/api/option-system').then(function (d) {
    var k = d && d.ok !== false && (d.keys || []).find(function (x) { return x.key === 'alerts.stale_after_min'; });
    if (k && ok(k.value) && k.value > 0) { STALE_MIN = Number(k.value); STALE_SRC = 'alerts.stale_after_min = ' + STALE_MIN + ' min'; setAge(); }
    var kn = d && d.ok !== false && (d.keys || []).find(function (x) { return x.key === 'stats.min_samples_for_pct'; });
    if (kn && ok(kn.value) && kn.value > 0) MIN_N = Number(kn.value);
  }).catch(function (e) { agCatch('iv-oi-ema.stale-cfg', e); });
  /* T123: the static NSE Industry map (public/data/sector-map.json); without it the Sector column is backend-only */
  getJson('/data/sector-map.json').then(function (d) {
    setSectorMap(d);
    if (SECTOR_MAP && TABLE && TAB === 'stocks') render();
  }).catch(function (e) { agCatch('iv-oi-ema.sector-map', e); });
  /* T103: a measured rate is shown only with n ≥ MIN_N; otherwise "—" with the n in the tooltip */
  function enoughN(n) { return ok(n) && n >= MIN_N; }
  function nDash(n, why) { return '<span class="mut" title="' + esc((why ? why + ' · ' : '') + 'not enough data (n=' + (ok(n) ? n : '—') + ' < ' + MIN_N + ')') + '">—</span>'; }
  /* T103: the research verdict box every board carries. `fail` comes from the backend (verdict.pass === false, or
     the backend's own text naming FAIL / no edge) — the page never decides a verdict. Always INFO ONLY · paper. */
  function verdictBox(title, text, fail, cols) {
    return '<tr class="t103-verdict"><td colspan="' + cols + '" class="l"><div class="ag-box t103-v ' + (fail ? 'fail' : '') + '"><h3>' + esc(title) + ' <span class="chip warn">INFO ONLY · paper</span></h3>' +
      (fail ? '<b class="dn">Research verdict: FAIL</b> — ' : '<b>Research verdict:</b> ') + esc(text || 'no verdict sent by the backend') + ' <span class="mut">No CALL / PUT advice; nothing here places an order.</span></div></td></tr>';
  }
  function failText(s) { return /\bFAIL|no edge|PF[^0-9]*0\.\d/i.test(String(s || '')); }
  function marketOpen() { return !!(window.UIKit && UIKit.market && /^open/.test(UIKit.market().c)); }
  function setAge() {
    if (!TABLE) { $('age').textContent = ''; $('region').classList.remove('is-stale'); return; }
    var s = Math.round((Date.now() - Date.parse(TABLE.at)) / 1000);
    var stale = marketOpen() && s > STALE_MIN * 60;
    $('region').classList.toggle('is-stale', stale);
    $('age').innerHTML = (stale ? UIKit.badge('stale', 'STALE', 'The table was built ' + Math.round(s / 60) + ' min ago — over the ' + STALE_SRC + '. Press Refresh.') + ' ' : '') + 'as of ' + esc(new Date(TABLE.at).toLocaleTimeString('en-IN', { hour12: false })) + ' IST · ' + s + ' s ago · scanner board ' + esc(TABLE.boardAt ? new Date(TABLE.boardAt).toLocaleTimeString('en-IN', { hour12: false }) : '—') + (TABLE.market && TABLE.market.note ? ' · ' + esc(TABLE.market.note) : '');
  }
  function loadTable(force) {
    $('age').textContent = 'loading…';
    return getJson('/api/iv-oi-ema/table' + (force ? '?force=1' : '')).then(function (d) {
      if (!d.ok) { TABLE = null; $('tb').innerHTML = '<tr><td class="l dn">' + esc(d.error || 'no table') + '</td></tr>'; $('age').textContent = ''; return; }
      TABLE = d; LOADED_AT = Date.now();
      $('nStocks').textContent = d.rows.filter(function (r) { return r.kind === 'stock'; }).length;
      $('nIndex').textContent = d.rows.filter(function (r) { return r.kind === 'index'; }).length;
      $('honesty').title = (d.honesty || []).join('\n');
      setAge(); if (TAB === 'stocks' || TAB === 'index') render();
    }).catch(function (e) { $('age').textContent = 'could not reach the server: ' + e.message; });
  }
  function loadBoard(name) {
    var u = name === 'alerts' ? '/api/alerts-engine/feed?limit=300' : name === 'settings' ? '/api/option-system' : '/api/iv-oi-ema/boards/' + name;
    $('tb').innerHTML = '<tr><td class="l mut">loading…</td></tr>';
    return getJson(u).then(function (d) { BOARD[name] = d; if (name === 'multiplier' && d.ok) $('nMult').textContent = d.count; if (TAB === name) render(); })
      .catch(function (e) { BOARD[name] = { ok: false, error: e.message }; if (TAB === name) render(); });
  }

  /* ── rendering ─────────────────────────────────────────────────────────── */
  function filterRows(rows) {
    var side = $('fSide').value, min = Number($('fMin').value) || 0, fl = $('fFlag').value, q = $('fQ').value.trim().toUpperCase();
    return rows.filter(function (r) {
      return (!side || r.side === side) && (!min || r.score.shown >= min) && (!fl || (r.flags || []).some(function (x) { return x.indexOf(fl) >= 0; })) && (!q || r.symbol.indexOf(q) >= 0);
    });
  }
  function sortRows(rows, getter) {
    if (SORT.k === null) return rows;
    return rows.slice().sort(function (a, b) {
      var x = getter(a), y = getter(b);
      if (x === y) return 0; if (x === null || x === undefined) return 1; if (y === null || y === undefined) return -1;
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * SORT.dir;
    });
  }
  function head(labels) {
    $('th').innerHTML = '<tr>' + labels.map(function (l, i) { return '<th data-i="' + i + '" class="' + (i < 2 ? 'l' : '') + (SORT.k === i ? (SORT.dir > 0 ? ' s-asc' : ' s-desc') : '') + '">' + esc(l) + '</th>'; }).join('') + '</tr>';
    [].forEach.call(document.querySelectorAll('#th th'), function (th) { th.onclick = function () { var i = Number(th.dataset.i); SORT = { k: i, dir: SORT.k === i ? -SORT.dir : -1 }; render(); }; });
  }
  function renderMain(kind) {
    $('bar').style.display = '';
    if (!TABLE) return;
    head(COLS.map(function (c) { return c[0]; }));
    var rows = filterRows(TABLE.rows.filter(function (r) { return r.kind === kind; }));
    rows = sortRows(rows, SORT.k !== null && COLS[SORT.k] ? function (r) { return cellVal(COLS[SORT.k], r); } : function () { return 0; });
    /* Step 9: an empty table says why (market closed / filters), not just "no rows" */
    if (!rows.length) { $('tb').innerHTML = '<tr><td class="l mut" colspan="' + COLS.length + '">' + (window.UIKit && UIKit.empty ? (TABLE.rows && TABLE.rows.length ? UIKit.empty('no_rows', 'No row passes these filters — ' + TABLE.rows.length + ' rows before filtering. Clear a filter.') : TABLE.market && !TABLE.market.open ? UIKit.empty('closed', TABLE.market.note || '') : UIKit.empty('no_rows', 'The scanner has not built a row yet today (first rows after the first 5-minute candle).')) : 'no rows for these filters') + '</td></tr>'; return; }
    $('tb').innerHTML = rows.map(function (r) {
      return '<tr class="' + (r.stale ? 'stale' : '') + '" data-s="' + esc(r.symbol) + '" title="' + esc(r.side === 'WAIT' ? 'WAIT — ' + (r.waitReasons || []).slice(0, 4).join(' · ') : r.exitPlan || '') + '">' +
        COLS.map(function (c) { return '<td class="' + (c[3] || '') + '"' + (c[4] ? ' data-a="' + c[4] + '"' : '') + '>' + cellHtml(c, r) + '</td>'; }).join('') + '</tr>';
    }).join('');
    [].forEach.call(document.querySelectorAll('#tb td[data-a]'), function (td) {
      td.onclick = function () {
        var s = td.parentNode.dataset.s, r = TABLE.rows.find(function (x) { return x.symbol === s; });
        var at = td.dataset.a === 'cross' && r && r.ema.crossBarT ? Math.floor(r.ema.crossBarT / 1000) : (r && r.ema.crossBarT ? Math.floor(r.ema.crossBarT / 1000) : null);
        openChart(s, 5, at);
      };
    });
    $('note').innerHTML = 'Click a symbol or an EMA Cross cell → the chart opens on that candle. Grey rows = STALE (data older than alerts.stale_after_min). Hover a cell for its source. ' + esc((TABLE.honesty || []).slice(0, 3).join(' '));
  }
  function genericTable(labels, rows, cells, onRow) {
    head(labels);
    if (!rows.length) { $('tb').innerHTML = '<tr><td class="l mut" colspan="' + labels.length + '">nothing yet</td></tr>'; return; }
    $('tb').innerHTML = rows.map(function (r, i) { return '<tr data-i="' + i + '" style="cursor:' + (onRow ? 'pointer' : 'default') + '">' + cells(r).map(function (c, j) { return '<td class="' + (j < 2 ? 'l' : '') + '">' + c + '</td>'; }).join('') + '</tr>'; }).join('');
    if (onRow) [].forEach.call(document.querySelectorAll('#tb tr'), function (tr) { tr.onclick = function (e) { if (e.target.tagName === 'A') return; onRow(rows[Number(tr.dataset.i)]); }; });
  }
  function linkTo(u) {
    /* any chart link the boards carry → symbol / tf / at for this page's own chart */
    try {
      var p = new URL(u, location.origin).searchParams;
      return { symbol: p.get('symbol') || p.get('inst') || p.get('q') || p.get('sym'), tf: Number(p.get('tf')) || 5, at: p.get('at') ? Number(p.get('at')) : null };
    } catch (e) { agCatch('iv-oi-ema.link', e, 'a board row carried a malformed chart link: the row opens nothing'); return null; }
  }
  /* ── REVERSAL STATS (T69, docs/233): summary cards, breakdowns, paper equity curve, best / worst setups.
     The HTML comes from /js/reversal-stats.js (pure, tested in node); this part only fetches and wires. */
  var RV = { view: 'signals', fam: 'SPEC', leg: 'ATM', dim: 'combination' }, RVDATA = null;
  /* the main table, taken before the stats pane (which holds tables of its own) is ever filled */
  var MAIN_T = document.querySelector('#region > table');
  function rvToggle() {
    return '<span class="rv-seg rv-view"><button data-rvview="signals" class="' + (RV.view === 'signals' ? 'on' : '') + '">Signals today</button><button data-rvview="stats" class="' + (RV.view === 'stats' ? 'on' : '') + '">REVERSAL STATS</button></span>';
  }
  function statsPane(on) {
    var t = MAIN_T;
    $('rvStats').hidden = !on; if (t) t.style.display = on ? 'none' : '';
  }
  function loadStats() {
    $('rvStats').innerHTML = rvToggle() + '<div class="mut">loading /api/iv-oi-ema/reversal/stats…</div>';
    return getJson('/api/iv-oi-ema/reversal/stats').then(function (d) { RVDATA = d; if (TAB === 'reversal' && RV.view === 'stats') renderStats(); })
      .catch(function (e) { agCatch('iv-oi-ema.rv-stats', e); RVDATA = { ok: false, error: e.message }; if (TAB === 'reversal' && RV.view === 'stats') renderStats(); });
  }
  function renderStats() {
    $('bar').style.display = 'none'; statsPane(true);
    if (!RVDATA) { loadStats(); return; }
    $('rvStats').innerHTML = rvToggle() + (window.RVStats ? RVStats.viewHtml(RVDATA, RV) : '<div class="dn">reversal-stats.js did not load</div>');
    $('note').textContent = 'REVERSAL STATS — out-of-sample walk-forward backtest + rolling paper, from /api/iv-oi-ema/reversal/stats. INFO ONLY: the page computes no rate; "—" = n < 30.';
  }
  document.addEventListener('click', function (e) {
    var v = e.target.closest && e.target.closest('[data-rvview]');
    if (v) { RV.view = v.dataset.rvview; render(); return; }
    var b = e.target.closest && e.target.closest('#rvStats button[data-rv]');
    if (!b) return;
    if (b.dataset.rv === 'reload') { RVDATA = null; renderStats(); return; }
    RV[b.dataset.rv] = b.dataset.v; renderStats();
  });
  $('rvStats').addEventListener('change', function (e) { if (e.target.dataset && e.target.dataset.rv === 'fam') { RV.fam = e.target.value; renderStats(); } });
  function renderBoard(name) {
    $('bar').style.display = 'none';
    var d = BOARD[name];
    if (!d) { loadBoard(name); return; }
    if (name === 'reversal') {
      if (RV.view === 'stats') { renderStats(); return; }
      if (!d.ok) { head(['Reversal engine']); $('tb').innerHTML = '<tr><td class="l mut">' + rvToggle() + esc(d.pending ? 'Coming in Phase 1E — ' + (d.note || '') : (d.error || 'not available')) + '</td></tr>'; $('note').textContent = 'Spec §4 Phase 1E: reversal signals with Wilson 95% success ranges (n < 30 → "Not enough data").'; return; }
      /* T103: spec §1E columns Stock Success % (n) | Option Success % (n) | Avg R. The backend sends one text
         "Stock …% (n=…, lo–hi%) | Option …% (n=…, …)" + n + avgR: the page only splits it at " | " (no rate is
         computed here) and shows "—" for Avg R when n < stats.min_samples_for_pct. MAILBOX T103: structured fields asked. */
      var succPart = function (o, i) {
        if (!o) return '—';
        var parts = String(o.text || o.line || '').split(' | ');
        var s = parts.length === 2 ? parts[i] : (i === 0 ? parts.join(' | ') : '');
        return s ? '<span class="why" title="' + esc(o.src || '') + '">' + esc(s) + '</span>' : '—';
      };
      genericTable(['Time', 'Symbol', 'Type', 'Score ±', 'Signals hit', 'Price', 'VWAP dist (ATR)', 'RSI div', 'OI wall', 'Mismatch', 'Stock Success % (n)', 'Option Success % (n)', 'Avg R', 'Side', 'ATM/OTM1 premium', 'Lots', 'SL/Target', 'Flags'], d.rows, function (r) {
        var p = r.premium || {}, su = r.success || null;
        return [esc(r.time), esc(r.sym) + ' <span class="chip ' + (r.kind === 'INDEX' ? 'info' : '') + '">' + esc(r.kind || '') + '</span>', '<span class="' + (r.type === 'TOP' ? 'dn' : 'up') + '">' + esc(r.type) + '</span>', esc(r.score),
          esc((r.signalsHit || []).join(' ')), f(r.price), f(r.vwapDistAtr), r.rsiDiv === null || r.rsiDiv === undefined ? '—' : (r.rsiDiv ? '✓' : '✗'), r.oiWall === null || r.oiWall === undefined ? '—' : (r.oiWall ? '✓' : '✗'),
          r.mismatch === null || r.mismatch === undefined ? '—' : esc(String(r.mismatch)), succPart(su, 0), succPart(su, 1),
          su && ok(su.avgR) ? (enoughN(su.n) ? '<span class="' + cls(su.avgR) + '" title="avg R after costs, ' + esc(su.src || '') + '">' + sg(su.avgR) + '</span>' : nDash(su.n, 'Avg R')) : '—',
          UIKit.sideChip(r.side, 'engine: ' + (r.engineSide || '')),
          f(p.ATM) + ' / ' + f(p.OTM1) + (p.src ? ' <span class="mut">' + esc(p.src) + '</span>' : ''), esc(r.lots == null ? '—' : r.lots), r.slTarget ? f(r.slTarget.sl) + ' / ' + f(r.slTarget.target) : '—', esc((r.flags || []).join(' '))];
      }, function (r) { var l = r.chart ? linkTo(r.chart) : null; if (l && l.symbol) openChart(l.symbol, l.tf, l.at, { kind: 'reversal', text: 'REVERSAL ' + (r.type || '') + ' ' + (r.score || ''), dir: r.type === 'TOP' ? 'down' : 'up' }); });
      $('tb').insertAdjacentHTML('afterbegin', '<tr><td colspan="18" class="l">' + rvToggle() + '<div class="ag-box lottery t103-v' + (d.verdict && d.verdict.pass === false ? ' fail' : '') + '"><h3>Reversal engine (Phase 1E) — ' + esc(d.day || '') + (d.fellBackFrom ? ' (no rows yet for ' + esc(d.fellBackFrom) + ')' : '') + ' <span class="chip warn">INFO ONLY · paper</span></h3>' + (d.verdict && d.verdict.pass === false ? '<b class="dn">Research verdict: FAIL</b> — ' : '') + esc(d.verdictText || '') + (d.rule ? '<br><b>' + esc(d.rule) + '</b>' : '') + '</div></td></tr>');
      $('note').textContent = d.definitions ? [d.definitions.stock, d.definitions.option, d.definitions.nRule].join(' ') : 'Rows from reversal-engine.js (Phase 1E).'; return;
    }
    if (!d.ok && name !== 'alerts') { head([name]); $('tb').innerHTML = '<tr><td class="l dn">' + esc(d.error || 'not available') + '</td></tr>'; return; }
    if (name === 'multiplier') {
      genericTable(['Contract', 'Underlying', 'Strike', 'CE/PE', 'Expiry', 'Days left', 'Low → Now', 'Multiple low / open / prev', 'Milestone', 'Time taken', 'Delta', 'IV', 'OI Δ', 'Volume x', 'Potential X', 'Reason (1B/1C/1D)'], d.rows, function (r) {
        return [ctrHtml(ctrObj(r), null, r.contract) + ' <span class="chip ' + (r.src === 'INDEX' ? 'info' : '') + '">' + esc(r.src) + '</span>', esc(r.underlying), esc(r.strike), '<span class="' + (r.type === 'CE' ? 'up' : 'dn') + '">' + r.type + '</span>', esc(r.expiry || '—'), ok(r.daysLeft) ? r.daysLeft : '—',
          f(r.low) + ' <span class="mut">(' + esc(r.lowAt) + ')</span> → ' + f(r.now), '<b>' + f(r.multLow) + 'X</b> / ' + f(r.multOpen) + 'X / ' + (ok(r.multPrev) ? f(r.multPrev) + 'X' : '—'),
          r.milestone ? '<span class="chip warn">' + esc(r.milestone) + '</span>' : '—', ok(r.minutesTaken) ? r.minutesTaken + ' min' : '—', '<span title="' + esc(r.deltaSrc || '') + '">' + f(r.delta) + '</span>', f(r.iv, 1),
          ok(r.oiChg) ? '<span class="' + cls(r.oiChg) + '" title="' + esc(r.oiChgSrc) + '">' + sg(r.oiChg, 0) + '</span>' : '—', f(r.volX, 1),
          r.potential && ok(r.potential.px1) ? f(r.potential.px1) + 'X <span class="mut">p≈' + f(r.potential.prob) + '</span>' : '—', '<span class="why" title="' + esc(r.reason || '') + '">' + esc(r.reason || '—') + '</span>'];
      }, function (r) { var l = linkTo(r.chart); if (l) openChart(l.symbol, l.tf, l.at, { kind: 'milestone', text: (r.milestone || 'multiple') + ' ' + ctrText(ctrObj(r), r.contract) }); });
      /* T103: a multiple is a recorded fact, not a forecast — the box says so with the backend's own note */
      $('tb').insertAdjacentHTML('afterbegin', verdictBox('MULTIPLIER BOARD (Phase 1A)', d.verdict && d.verdict.text ? d.verdict.text : (d.note || ''), d.verdict ? d.verdict.pass === false : false, 16));
      $('note').textContent = (d.note || '') + ' Click a row → the chart at the milestone candle.'; return;
    }
    if (name === 'mismatch') {
      /* T103: spec §1C — each event: time, type, strength 1–10, favours CALL / PUT / NONE. Strength "—" when the
         backend sends none (today: null for every rule — MAILBOX T103). Verdict: backend verdict field when sent,
         else its own source text (which names docs/209 T3 FAIL). */
      genericTable(['Time', 'Underlying', 'Type', 'Title', 'Strength', 'Favours', 'Detail', 'Tag'], d.rows, function (r) {
        return [esc(r.time), esc(r.underlying || '—'), esc(r.type), esc(r.title), ok(r.strength) ? esc(r.strength) + '<span class="mut">/10</span>' : '<span class="mut" title="the backend sent no strength for this rule">—</span>', r.favours ? chip(r.favours) : '<span class="mut">NONE</span>', '<span class="why" title="' + esc(r.detail || '') + '">' + esc(r.detail || '—') + '</span>', esc(r.tag || '')];
      }, function (r) { var l = r.chart ? linkTo(r.chart) : null; if (l && l.symbol) openChart(String(l.symbol).toUpperCase(), [3, 5, 15].indexOf(l.tf) >= 0 ? l.tf : 5, l.at, { kind: 'mismatch', text: 'MISMATCH ' + (r.title || '') }); });
      var mv = d.verdict || null, mt = mv && mv.text ? mv.text : (d.source || '');
      $('tb').insertAdjacentHTML('afterbegin', verdictBox('MISMATCH BOARD (Phase 1C)', mt, mv ? mv.pass === false : failText(mt), 8));
      $('note').textContent = 'Click a row → the chart at that candle. "Favours" is the rule\'s classic reading, not a measured edge. ' + (d.source || ''); return;
    }
    if (name === 'writing') {
      genericTable(['Time', 'Underlying', 'Strike', 'CE/PE', 'Class', 'OI Now', 'OI Δ 15m', 'OI Δ Day', 'Premium Δ %', 'Strength', 'Distance from spot %', 'Meaning'], d.rows, function (r) {
        return [esc(r.time) + ' <span class="mut">' + r.tf + 'm</span>', esc(r.underlying) + ' <span class="chip">' + esc(r.src) + '</span>', esc(r.strike), esc(r.side), '<span class="chip">' + esc(r.type) + '</span>',
          ok(r.oiNow) ? Math.round(r.oiNow).toLocaleString('en-IN') : '—', sg(r.oiChg15, 0), sg(r.oiChgDay, 0), sg(r.dPpct), ok(r.strength) ? r.strength : '—', sg(r.distPct), esc(r.meaning || '')];
      }, function (r) { openChart(r.underlying, [3, 5, 15].indexOf(r.tf) >= 0 ? r.tf : 5, ok(r.t) ? Math.floor(r.t / 1000) : null, { kind: 'writing', text: (r.type || '') + ' ' + ctrText({ symbol: r.underlying, expiry: r.expiry, type: r.side, strike: r.strike }, [r.strike, r.side].join(' ')) }); });
      /* T103: verdict = backend verdict field when sent, else its note ("measured no edge", docs/204 §0) */
      var wv = d.verdict || null, wt = wv && wv.text ? wv.text : (d.note || '');
      $('tb').insertAdjacentHTML('afterbegin', verdictBox('WRITING BOARD (Phase 1D) — ' + (d.label || ''), wt, wv ? wv.pass === false : failText(wt), 12));
      $('note').textContent = 'Click a row → the chart at that candle with the writing layer. OI in contracts (OI ÷ lot). "Meaning" is the classic reading, not a forecast.'; return;
    }
    if (name === 'lottery') {
      head(['Contract', 'Underlying', 'Expiry', 'Days left', 'Premium', 'IV', 'Potential X (1× / 2× exp move)', 'Prob ≈ |delta|', 'Measured P(reach bucket X)', 'Lots for capital', 'Zero-risk ₹', 'Profit 2X / 5X / 25X', 'Side']);
      var rowsL = d.rows || [], rowsC = d.candidates || [];
      var row = function (r) {
        var m = r.measured || {}, c = r.capital || {};
        return '<tr data-c="' + esc(r.chart) + '" style="cursor:pointer"><td class="l">' + ctrHtml(ctrObj(r), null, r.contract) + '</td><td class="l">' + esc(r.underlying) + '</td><td>' + esc(r.expiry) + '</td><td>' + (ok(r.daysLeft) ? r.daysLeft : '—') + '</td><td>' + f(r.premium) + '</td><td>' + f(r.iv, 1) + '</td><td><b>' + f(r.px1, 1) + 'X</b> / ' + f(r.px2, 1) + 'X</td><td>' + f(r.prob) + ' <span class="mut">approx</span></td><td>' +
          (m.measured && enoughN(m.n) ? f(100 * (r.bucket === 'LOTTERY' ? m.p25 : r.bucket === '5X' ? m.p5 : m.p2), 1) + '% <span class="mut">n=' + esc(m.n) + '</span>' : nDash(m.n, m.reason || '')) + '</td><td>' + (c.capitalTooLow ? UIKit.badge('capital_low') : ok(c.lots) ? c.lots : '—') + '</td><td>' + inr(c.zeroRiskRs) + '</td><td>' +
          (c.profitAt ? Object.keys(c.profitAt).map(function (k) { return inr(c.profitAt[k]); }).join(' / ') : '—') + '</td><td>' + (r.bucket === 'LOTTERY' ? '<span class="chip warn">NO SIDE</span>' : '<span class="chip info">' + esc(r.bucketLabel) + '</span>') + '</td></tr>';
      };
      $('tb').innerHTML = '<tr class="t103-verdict"><td colspan="13" class="l"><div class="ag-box lottery t103-v"><h3>LOTTERY — very low probability <span class="chip warn">INFO ONLY · paper</span></h3>' + esc(d.rule || '') + ' ' + rowsL.length + ' contract(s). <span class="mut">Measured "—" = n &lt; ' + MIN_N + '. No CALL / PUT advice.</span></div></td></tr>' +
        (rowsL.length ? rowsL.map(row).join('') : '<tr><td colspan="13" class="l mut">no contract at ≥ the lottery multiple now</td></tr>') +
        '<tr><td colspan="13" class="l"><div class="ag-box"><h3>2X / 5X candidates (Phase 1B)</h3>Potential X at 1× the expected move with |delta| ≥ the bucket\'s probability. A candidate is not a side; the Measured column is what happened.</div></td></tr>' +
        (rowsC.length ? rowsC.map(row).join('') : '<tr><td colspan="13" class="l mut">no candidate now</td></tr>');
      [].forEach.call(document.querySelectorAll('#tb tr[data-c]'), function (tr) { tr.onclick = function () { var l = linkTo(tr.dataset.c); if (l) openChart(l.symbol, l.tf, l.at); }; });
      $('note').textContent = 'Click a row → the chart of that underlying. Prob = |delta|, risk-neutral, approx.'; return;
    }
    if (name === 'alerts') {
      var rows = (d.rows || []).slice().reverse();
      genericTable(['Time', 'Priority', 'Tag', 'Title', 'Subject', 'Message'], rows, function (r) {
        var subj = r.contract ? ctrHtml(r.contract, null, [r.contract.sym, r.contract.strike || '', r.contract.type || ''].join(' ')) : esc(r.subject || '');
        return [esc(r.hm), '<span class="chip ' + (r.priority === 'P1' ? 'warn' : 'info') + '">' + esc(r.priority) + '</span>', esc(r.tag || ''), esc(r.title) + BarsChip.html(r.bars, null, { compact: true }), subj, '<span class="why" title="' + esc(r.text || '') + '">' + esc((r.text || '').split('\n')[1] || '') + '</span>'];
      }, function (r) { var l = r.chart ? linkTo(r.chart) : null; if (l && l.symbol) openChart(String(l.symbol).toUpperCase(), [3, 5, 15].indexOf(l.tf) >= 0 ? l.tf : 5, l.at, { kind: 'alert', text: (r.priority || '') + ' ' + (r.title || '') }); });
      $('tb').insertAdjacentHTML('afterbegin', '<tr class="t103-verdict"><td colspan="6" class="l"><div class="ag-box t103-v"><h3>ALERTS (§8) <span class="chip warn">INFO ONLY · paper</span></h3>Each alert is a rule firing, not advice. A "Side" inside a message is the rule\'s label — no order is placed and the EMA, reversal, mismatch and writing families have FAIL / no-edge verdicts (see their tabs).</div></td></tr>');
      $('note').innerHTML = 'Click a row → the chart at the alert\'s candle. Alerts from alerts-engine (the same feed as <a href="/alerts.html">alerts.html</a> — on/off, mute LOTTERY, quiet mode and the day summary are there).'; return;
    }
    if (name === 'settings') {
      /* T103: SETTINGS is READ ONLY here. The old in-page Save POSTed /api/option-system with no reason, no dry run
         and no confirmation. Editing goes through the ONE safe path — /option-system.html (POST /api/config/change
         with who + reason + server dry run + a confirm dialog listing every old → new). This tab never POSTs. */
      var SEC = ['alerts', 'multiplier', 'score', 'gates', 'iv', 'oi', 'writing', 'mismatch', 'option_trade', 'session', 'stats', 'risk'];
      var keysS = (d.keys || []).filter(function (k) { return SEC.indexOf(k.section) >= 0; })
        .sort(function (a, b) { return SEC.indexOf(a.section) - SEC.indexOf(b.section); });
      head(['Settings — config/option-system.json (read only here)']);
      var val = function (k) { var v = k.value; return v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v); };
      $('tb').innerHTML = '<tr class="t103-verdict"><td class="l"><div class="ag-box t103-v"><h3>SETTINGS (§10) <span class="chip warn">read only here</span></h3>' +
        'To change a value use <a id="sEdit" href="/option-system.html">Option Settings → safe Save</a> (who + reason + server dry run + confirm, every change logged old → new). This tab sends nothing to the server.</div></td></tr>' +
        '<tr><td class="l"><div class="settings">' + keysS.map(function (k) { return '<label title="' + esc((k.label || k.desc || '') + (k.help ? ' — ' + k.help : '')) + '"><span>' + esc(k.key) + '</span><output data-k="' + esc(k.key) + '">' + esc(val(k)) + '</output></label>'; }).join('') +
        '</div><div class="mut" id="sLog">recent changes: loading…</div></td></tr>';
      getJson('/api/config/changes?file=option-system&limit=5').then(function (j) {
        var c = (j && j.changes) || [];
        $('sLog') && ($('sLog').innerHTML = 'Recent changes (newest first): ' + (c.length ? c.map(function (x) { return esc(String(x.at || '').slice(0, 16).replace('T', ' ')) + ' UTC ' + esc(x.key) + ' ' + esc(JSON.stringify(x.old)) + ' → ' + esc(JSON.stringify(x.new)) + ' <span class="mut">(' + esc(x.who || '—') + ': ' + esc(x.reason || '—') + ')</span>'; }).join(' · ') : 'none'));
      }).catch(function (e) { agCatch('iv-oi-ema.cfg-log', e); if ($('sLog')) $('sLog').textContent = 'recent changes: could not load (' + e.message + ')'; });
      $('note').innerHTML = 'Read only. Editing is on <a href="/option-system.html">Option Settings</a>, which validates every key (unknown key / wrong range refused) and logs each change.'; return;
    }
  }
  /* T107 LEARNING tab (public/js/learning-panel.js): paper vs backtest + learning progress, read only.
     Live = GET /api/iv-oi-ema/learning (asked from S1, MAILBOX T107); ?fixture=1 = the hand-made sample. */
  var LNDATA = null;
  function lnPane(on) { $('lnPanel').hidden = !on; if (on && MAIN_T) MAIN_T.style.display = 'none'; }
  function renderLearning() {
    $('bar').style.display = 'none'; lnPane(true);
    if (!window.LearningPanel) { $('lnPanel').innerHTML = '<div class="dn">learning-panel.js did not load</div>'; return; }
    if (!LNDATA) {
      $('lnPanel').innerHTML = '<div class="mut">loading ' + esc(LearningPanel.URL_LIVE) + '…</div>';
      LearningPanel.load(window).then(function (x) { LNDATA = x; if (TAB === 'learning') renderLearning(); })
        .catch(function (e) { agCatch('iv-oi-ema.learning', e); LNDATA = { data: { ok: false, error: e.message }, fixture: false }; if (TAB === 'learning') renderLearning(); });
      return;
    }
    $('lnPanel').innerHTML = LearningPanel.viewHtml(LNDATA.data, { fixture: LNDATA.fixture });
    $('note').textContent = 'LEARNING — Phase 5 paper vs backtest gap and Phase 8 learning progress, from the backend only. The page computes no rate and no gap; nothing here changes a weight or a gate.';
  }
  function render() {
    /* T141: the SAMPLED / WS / OFFICIAL chip from the payload of the tab on screen (table or board); none when it sends no label */
    BarsChip.after('age', (TAB === 'stocks' || TAB === 'index') ? TABLE : BOARD[TAB]);
    if (TAB !== 'learning') lnPane(false);
    if (TAB === 'learning') { statsPane(false); return renderLearning(); }
    if (!(TAB === 'reversal' && RV.view === 'stats')) statsPane(false);
    if (TAB === 'stocks') return renderMain('stock');
    if (TAB === 'index') return renderMain('index');
    return renderBoard(TAB);
  }
  [].forEach.call(document.querySelectorAll('#tabs button'), function (b) {
    b.onclick = function () {
      [].forEach.call(document.querySelectorAll('#tabs button'), function (x) { x.classList.toggle('on', x === b); });
      TAB = b.dataset.t; SORT = { k: null, dir: -1 }; tkView();
      if (TAB !== 'learning') lnPane(false);
      if (TAB === 'reversal' && RV.view === 'stats') renderStats(); else statsPane(false);
      if (TAB !== 'stocks' && TAB !== 'index' && TAB !== 'learning') loadBoard(TAB); else render();
    };
  });
  ['fSide', 'fMin', 'fFlag'].forEach(function (id) { $(id).addEventListener('change', render); });
  $('fQ').addEventListener('input', render);
  $('bRef').onclick = function () { loadTable(true); };

  /* ── chart modal ───────────────────────────────────────────────────────── */
  var CH = { main: null, prem: null, s: {}, data: null, opt: null, sym: null, tf: 5, at: null };
  var LW = window.LightweightCharts;
  function chartOpts(el, hideTime) {
    var css = getComputedStyle(document.body);
    return { width: el.clientWidth, height: el.clientHeight, layout: { background: { color: 'transparent' }, textColor: css.color || '#9aa' },
      grid: { vertLines: { color: 'rgba(148,163,184,.08)' }, horzLines: { color: 'rgba(148,163,184,.08)' } },
      rightPriceScale: { borderColor: 'rgba(148,163,184,.2)' }, crosshair: { mode: 0 },
      localization: { timeFormatter: function (t) { return istDT(t); } },
      timeScale: { borderColor: 'rgba(148,163,184,.2)', timeVisible: true, secondsVisible: false, visible: !hideTime, tickMarkFormatter: function (t, type) { return type < 3 ? new Date((t + IST) * 1000).toISOString().slice(5, 10) : istHM(t); } } };
  }
  function destroy() { try { if (CH.main) CH.main.remove(); if (CH.prem) CH.prem.remove(); } catch (e) { agCatch('iv-oi-ema.remove', e, 'chart already removed (the library throws on a second remove); the reference is dropped next'); } CH.main = CH.prem = null; CH.s = {}; }
  /* Step 4 (docs/231): every click path opens the ONE shared chart drawer (UIKit.openChart), with this
     page's row detail as its side panel and the row's own event as a marker. The page's deep link
     ?symbol=&tf=&at= keeps working. The old modal (#modal, ids kept) is the fallback when the kit is absent. */
  var LAYERS = ['ema9', 'ema21', 'vwap', 'vol', 'markers', 'walls', 'writing', 'premium'];
  function openChart(sym, tf, at, mark) {
    if (!sym) return;
    if (!(window.UIKit && UIKit.openChart)) return legacyOpen(sym, tf, at);
    var S = String(sym).toUpperCase(), T = [3, 5, 15].indexOf(Number(tf)) >= 0 ? Number(tf) : 5, A = ok(at) ? Number(at) : null;
    var q = new URLSearchParams(location.search); q.set('symbol', S); q.set('tf', T); if (A) q.set('at', A); else q.delete('at');
    history.replaceState(null, '', location.pathname + '?' + q.toString());
    UIKit.openChart(S, String(T), A, LAYERS, {
      sideHtml: sideHtml(S), source: 'iv-oi-ema', staleMin: STALE_MIN,
      markers: mark && A ? [{ t: A, kind: mark.kind, text: mark.text, dir: mark.dir || null }] : [],
      onClose: function () {
        var p = new URLSearchParams(location.search); p.delete('symbol'); p.delete('tf'); p.delete('at');
        history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : ''));
      }
    }).catch(function (e) { agCatch('iv-oi-ema.drawer', e, 'the kit fell back to the full chart page'); });
  }
  function legacyOpen(sym, tf, at) {
    if (!sym) return;
    CH.sym = String(sym).toUpperCase(); CH.tf = [3, 5, 15].indexOf(Number(tf)) >= 0 ? Number(tf) : 5; CH.at = ok(at) ? Number(at) : null;
    $('modal').classList.add('on');
    [].forEach.call(document.querySelectorAll('#mTf button'), function (b) { b.classList.toggle('on', Number(b.dataset.v) === CH.tf); });
    var q = new URLSearchParams(location.search); q.set('symbol', CH.sym); q.set('tf', CH.tf); if (CH.at) q.set('at', CH.at); else q.delete('at');
    history.replaceState(null, '', location.pathname + '?' + q.toString());
    $('mTitle').textContent = CH.sym; $('mInfo').textContent = 'loading…'; $('mMeta').textContent = '';
    $('mAny').href = '/chart-any.html?' + (['NIFTY', 'BANKNIFTY', 'SENSEX'].indexOf(CH.sym) >= 0 ? 'inst=' : 'q=') + encodeURIComponent(CH.sym) + '&tf=' + CH.tf + (CH.at ? '&at=' + CH.at : '') + '&overlays=writing';
    sideFor(CH.sym);
    Promise.all([getJson('/api/iv-oi-ema/chart/' + encodeURIComponent(CH.sym) + '?tf=' + CH.tf + (CH.at ? '&at=' + CH.at : '')), getJson('/api/iv-oi-ema/option/' + encodeURIComponent(CH.sym) + '?tf=' + CH.tf).catch(function (e) { agCatch('iv-oi-ema.legacy-option', e, 'legacy modal: no premium pane, the candles still draw'); return null; })])
      .then(function (a) { CH.data = a[0]; CH.opt = a[1]; draw(); }).catch(function (e) { $('mInfo').textContent = 'chart failed: ' + e.message; });
  }
  function closeChart() {
    $('modal').classList.remove('on'); destroy();
    var q = new URLSearchParams(location.search); q.delete('symbol'); q.delete('tf'); q.delete('at');
    history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : ''));
  }
  function draw() {
    destroy();
    var d = CH.data;
    if (!d || !d.ok) { $('mInfo').textContent = (d && d.error) || 'no candles'; return; }
    var el = $('chMain'), ep = $('chPrem');
    CH.main = LW.createChart(el, chartOpts(el, false));
    var c = CH.main.addCandlestickSeries({ upColor: '#26d0a0', downColor: '#ff5470', borderVisible: false, wickUpColor: '#26d0a0', wickDownColor: '#ff5470' });
    var T = function (ms) { return Math.floor(ms / 1000); };
    c.setData(d.candles.map(function (k) { return { time: T(k.t), open: k.o, high: k.h, low: k.l, close: k.c }; }));
    var line = function (key, color, w, style) { var s = CH.main.addLineSeries({ color: color, lineWidth: w || 1, lineStyle: style || 0, priceLineVisible: false, lastValueVisible: false }); s.setData(d.candles.filter(function (k) { return ok(k[key]); }).map(function (k) { return { time: T(k.t), value: k[key] }; })); return s; };
    CH.s.e9 = line('ema9', '#3d8bff', 2); CH.s.e21 = line('ema21', '#ff8c42', 2);
    if ($('mVwap').checked) { line('vwap', '#c39bff', 1); line('vwapUp', '#c39bff', 1, 2); line('vwapDn', '#c39bff', 1, 2); }
    var vol = CH.main.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', priceLineVisible: false, lastValueVisible: false });
    CH.main.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    vol.setData(d.candles.filter(function (k) { return ok(k.v); }).map(function (k) { return { time: T(k.t), value: k.v, color: k.c >= k.o ? 'rgba(38,208,160,.35)' : 'rgba(255,84,112,.35)' }; }));
    /* markers: every stored cross of today on this timeframe + the focus candle */
    var mk = (d.crosses || []).map(function (x) { return { time: T(x.t), position: x.dir === 'BULL' ? 'belowBar' : 'aboveBar', color: x.dir === 'BULL' ? '#26d0a0' : '#ff5470', shape: x.dir === 'BULL' ? 'arrowUp' : 'arrowDown', text: x.label }; });
    var F = d.focus;
    if (F && !(d.crosses || []).some(function (x) { return x.t === F.t; })) mk.push({ time: T(F.t), position: 'aboveBar', color: '#ffd400', shape: 'circle', text: 'here' });
    mk.sort(function (a, b) { return a.time - b.time; });
    c.setMarkers(mk);
    if (F) c.createPriceLine({ price: F.price, color: '#ffd400', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: F.cross ? 'cross' : 'focus' });
    if ($('mWalls').checked && d.oiWalls) {
      (d.oiWalls.ce || []).forEach(function (w, i) { c.createPriceLine({ price: w.k, color: '#ff5470', lineWidth: i ? 1 : 2, lineStyle: i ? 1 : 0, axisLabelVisible: i === 0, title: 'CE wall ' + w.k }); });
      (d.oiWalls.pe || []).forEach(function (w, i) { c.createPriceLine({ price: w.k, color: '#26d0a0', lineWidth: i ? 1 : 2, lineStyle: i ? 1 : 0, axisLabelVisible: i === 0, title: 'PE wall ' + w.k }); });
    }
    if ($('mWrite').checked && d.writing && d.writing.zones) {
      (d.writing.zones.CW || []).forEach(function (z) { c.createPriceLine({ price: z.strike, color: '#ff5470', lineWidth: 1, lineStyle: 3, axisLabelVisible: false, title: z.label }); });
      (d.writing.zones.PW || []).forEach(function (z) { c.createPriceLine({ price: z.strike, color: '#26d0a0', lineWidth: 1, lineStyle: 3, axisLabelVisible: false, title: z.label }); });
    }
    if (F) CH.main.timeScale().setVisibleLogicalRange({ from: F.index - 50, to: F.index + 20 }); else CH.main.timeScale().fitContent();
    $('mInfo').innerHTML = F ? '<b>' + esc(F.label) + '</b><br>candle ' + esc(F.candleOpen) + '–' + esc(F.time) + ' IST · price ₹' + f(F.price) + '<br>EMA ' + d.ema.fast + ' ' + f(F.emaFast) + ' · EMA ' + d.ema.slow + ' ' + f(F.emaSlow) + '<br>bars since ' + F.barsSince + ' · since ' + sg(F.sincePct) + '%' : 'no candle at that time';
    $('mMeta').textContent = d.tag + ' ' + d.tf + 'm · ' + d.candles.length + ' closed bars' + (d.formingDropped ? ' (forming bar not drawn)' : '') + ' · ' + (d.crosses || []).length + ' crosses today';
    BarsChip.after('mMeta', CH.opt, { prefix: 'CE/PE pane' });   // T141: /api/iv-oi-ema/option bars label (the underlying chart is official)
    /* premium pane: ATM CE / PE minute closes on this timeframe, SL / book / target lines, IV on the left */
    CH.prem = LW.createChart(ep, Object.assign(chartOpts(ep, false), { leftPriceScale: { visible: true, borderColor: 'rgba(148,163,184,.2)' } }));
    var o = CH.opt, leg = $('mLeg').value, S = o && o.ok && o.series ? o.series[leg] : null;
    if (S && S.bars && S.bars.length) {
      var pc = CH.prem.addCandlestickSeries({ upColor: '#26d0a0', downColor: '#ff5470', borderVisible: false, wickUpColor: '#26d0a0', wickDownColor: '#ff5470', title: ctrText({ symbol: o.symbol, expiry: S.expiry || o.expiry, type: leg, strike: S.strike }, [leg, S.strike].join(' ')) });
      pc.setData(S.bars.map(function (k) { return { time: T(k.t), open: k.o, high: k.h, low: k.l, close: k.c }; }));
      if (S.lines) { pc.createPriceLine({ price: S.lines.sl, color: '#ff5470', lineStyle: 2, title: 'SL' }); pc.createPriceLine({ price: S.lines.book, color: '#ffc24b', lineStyle: 2, title: '+book' }); pc.createPriceLine({ price: S.lines.target, color: '#26d0a0', lineStyle: 2, title: 'target' }); }
    }
    if (o && o.ok && o.ivSeries && o.ivSeries.length) {
      var iv = CH.prem.addLineSeries({ color: '#c39bff', lineWidth: 2, priceScaleId: 'left', priceLineVisible: false, title: 'ATM IV' });
      var seen = {}; iv.setData(o.ivSeries.map(function (p) { return { time: T(p.t), value: p.iv }; }).filter(function (p) { if (seen[p.time]) return false; seen[p.time] = 1; return true; }));
    }
    try { CH.main.timeScale().subscribeVisibleTimeRangeChange(function (r) { if (r && CH.prem) try { CH.prem.timeScale().setVisibleRange(r); } catch (e2) { agCatch('iv-oi-ema.range', e2, 'visible range has no premium bars: this one scroll leaves the panes unsynced'); } }); } catch (e) { agCatch('iv-oi-ema.sync', e); }
    if (!S || !S.bars || !S.bars.length) $('mInfo').innerHTML += '<br><span class="mut">premium pane: no recorded minutes for the ATM ' + leg + '</span>';
  }
  function kv(a) { return '<div class="kv">' + a.map(function (x) { return '<b>' + esc(x[0]) + '</b><span>' + x[1] + '</span>'; }).join('') + '</div>'; }
  function sideFor(sym) { $('mSide').innerHTML = sideHtml(sym); }
  function sideHtml(sym) {
    var r = TABLE && TABLE.rows.find(function (x) { return x.symbol === sym; });
    if (!r) return '<span class="mut">This symbol is not in the table (board row or index without a scanner row).</span>';
    var h = '<div class="sec">' + chip(r.side) + ' score ' + r.score.shown + '/10 ' + esc(r.score.sign) + ' · raw ' + r.score.raw + '/' + r.score.rawMax + '</div>';
    if (r.side === 'WAIT') h += '<div class="mut">' + (r.waitReasons || []).map(esc).join('<br>') + '</div>'; else h += '<div>' + esc(r.exitPlan || '') + '</div>';
    h += '<div class="sec">Gates</div><div class="gl">' + r.gates.map(function (g) { return '<span class="chip ' + (g.status === 'PASS' ? 'pass' : 'fail') + '">' + g.status + '</span><span><b>' + esc(g.label) + '</b> — ' + esc(g.reason) + '</span>'; }).join('') + '</div>';
    h += '<div class="sec">Score parts</div><div class="gl">' + r.score.parts.map(function (p) { return '<span class="' + cls(p.points) + '">' + (p.has ? sg(p.points, 0) : '—') + '</span><span>' + esc(p.key) + ' <span class="mut">' + esc(p.why || '') + '</span></span>'; }).join('') + '</div>';
    ['atm', 'otm1'].forEach(function (k) {
      var g = r.legs[k], p = r.potential[k] || {}, m = p.measured || {}, pl = g.plan || {};
      h += '<div class="sec">' + (window.agContract ? agContract.html({ symbol: r.symbol, expiry: g.expiry || r.expiry, type: g.type, strike: g.strike }, { tag: k.toUpperCase() }) : esc([k.toUpperCase(), g.strike, g.type].join(' '))) + ' <span class="mut">' + esc((g.src || []).join(' + ')) + '</span></div>' + kv([
        ['Premium', f(g.premium) + ' (bid ' + f(g.bid) + ' / ask ' + f(g.ask) + ', spread ' + f(g.spreadPct, 1) + '%)'], ['IV / delta', f(g.iv, 1) + ' / ' + f(g.delta, 3) + ' <span class="mut">' + esc(g.deltaSrc || '') + '</span>'],
        ['Lot · 1 lot', (ok(g.lot) ? g.lot : '—') + ' · ' + inr(pl.oneLot)], ['Lots for capital', pl.capitalTooLow ? UIKit.badge('capital_low') : (ok(pl.lots) ? pl.lots : '—')],
        ['SL / book / target', f(pl.sl) + ' / ' + f(pl.book) + ' / ' + f(pl.target)], ['Loss / profit ₹', inr(pl.lossRs) + ' / ' + inr(pl.profitRs) + ' <span class="mut">net, estimate</span>'],
        ['Potential X', (ok(p.px1) ? f(p.px1) + 'X' : '—') + ' at 1× · ' + (ok(p.px2) ? f(p.px2) + 'X' : '—') + ' at 2× exp move'], ['Prob', f(p.prob) + ' <span class="mut">approx |delta|</span>'],
        ['Measured', m.measured && enoughN(m.n) ? 'P(2X) ' + f(100 * m.p2, 1) + '% · P(5X) ' + f(100 * m.p5, 1) + '% · P(25X) ' + f(100 * m.p25, 1) + '% (n=' + m.n + ')' : '<span class="mut">' + esc(m.reason || 'not enough data') + '</span>'],
        ['Bucket', p.bucketLabel ? '<span class="chip ' + (p.bucket === 'LOTTERY' ? 'warn' : 'info') + '">' + esc(p.bucketLabel) + '</span>' : '—'],
        ['Capital view', p.capital && p.capital.lots ? inr(p.capital.zeroRiskRs) + ' at risk · profit ' + Object.keys(p.capital.profitAt || {}).map(function (x) { return x + 'X ' + inr(p.capital.profitAt[x]); }).join(' · ') : '—']]);
    });
    h += '<div class="sec">Potential score ' + r.potentialScore.score + '/10 <span class="mut">(' + r.potentialScore.has + ' of ' + r.potentialScore.of + ' checks had data)</span></div><div class="gl">' + r.potentialScore.parts.map(function (p) { return '<span>' + (p.value === null ? '—' : p.value ? '+' + p.weight : '0') + '</span><span>' + esc(p.label) + (p.why ? ' <span class="mut">' + esc(p.why) + '</span>' : '') + '</span>'; }).join('') + '</div>';
    h += '<div class="sec">7-point IV check</div><div class="gl">' + (r.ivCheck || []).map(function (p) { return '<span>' + p.n + '</span><span><b>' + esc(p.item) + '</b>: ' + esc(p.value) + (p.why ? ' <span class="mut">' + esc(p.why) + '</span>' : '') + '</span>'; }).join('') + '</div>';
    h += '<div class="sec">Writing link (1D)</div><div class="mut">' + esc(r.writingLink.why || '—') + ' · ' + esc(r.writingLink.coveringWhy || '—') + '</div>';
    h += '<div class="sec">Exit plan</div><div>' + esc(r.exitPlan || 'shown on CALL / PUT rows only') + '</div>';
    return h;
  }
  [].forEach.call(document.querySelectorAll('#mTf button'), function (b) { b.onclick = function () { legacyOpen(CH.sym, Number(b.dataset.v), CH.at); }; });
  ['mVwap', 'mWalls', 'mWrite', 'mLeg'].forEach(function (id) { $(id).addEventListener('change', draw); });
  $('mClose').onclick = closeChart;
  $('modal').addEventListener('click', function (e) { if (e.target === $('modal')) closeChart(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('modal').classList.contains('on')) closeChart(); });
  window.addEventListener('resize', function () { if (CH.main) { try { CH.main.applyOptions({ width: $('chMain').clientWidth, height: $('chMain').clientHeight }); CH.prem.applyOptions({ width: $('chPrem').clientWidth, height: $('chPrem').clientHeight }); } catch (e) { agCatch('iv-oi-ema.resize', e, 'chart closed or premium pane not drawn: nothing to resize'); } } });

  /* ── live push: changed rows after each closed 5-minute candle ─────────── */
  /* Step 8: a burst of pushed rows renders at most 4 times a second (and not at all while the tab is hidden) */
  var renderSoon = window.UIKit && UIKit.batch ? UIKit.batch(function () { if (TAB === 'stocks' || TAB === 'index') render(); }, 250) : function () { if (TAB === 'stocks' || TAB === 'index') render(); };
  try {
    var es = new EventSource('/api/iv-oi-ema/stream');
    es.addEventListener('rows', function (ev) {
      try {
        var d = JSON.parse(ev.data); if (!TABLE) return;
        d.rows.forEach(function (r) { var i = TABLE.rows.findIndex(function (x) { return x.symbol === r.symbol; }); if (i >= 0) TABLE.rows[i] = r; else TABLE.rows.push(r); });
        TABLE.at = d.at; setAge(); renderSoon();
      } catch (e) { agCatch('iv-oi-ema.sse-frame', e); /* a bad frame is skipped */ }
    });
  } catch (e) { agCatch('iv-oi-ema.sse', e); /* no SSE: the 60-s refresh below still runs */ }
  setInterval(setAge, 5000);
  setInterval(function () { if (!document.hidden && Date.now() - LOADED_AT > 60000) loadTable(false); }, 15000);

  /* ── shared table helper (Step 7, docs/231): sticky Time + Symbol, column chooser, filter, density, CSV,
     cards on a phone. The page keeps its own sort (header click) and its own filters; the helper only decorates. */
  /* T104: STOCKS + INDEX share one column choice ('main', DEFAULT_HIDDEN until the viewer picks); each board keeps
     its own (all shown by default), so hiding a main-table column never hides a board column of the same name. */
  var TK = null;
  function tkView() { if (TK && TK.view) TK.view(TAB === 'stocks' || TAB === 'index' ? 'main' : TAB, TAB === 'stocks' || TAB === 'index' ? DEFAULT_HIDDEN : []); }
  if (window.UIKit && UIKit.table) UIKit.table(document.querySelector('#region table'), {
    key: 'iv-oi-ema', sort: false, stick: 2, toolbar: $('bar'), defaultHidden: DEFAULT_HIDDEN,
    card: { title: ['Symbol', 'Contract', 'Underlying'], score: ['Score', 'Strength'], side: ['Side', 'Favours'], keys: ['EMA Cross', 'IV Now', 'Potential X', 'Multiple', 'Strike', 'Title'] }
  }).then(function (t) { TK = t; tkView(); }).catch(function (e) { agCatch('iv-oi-ema.table-kit', e, 'the table helper did not load: the plain table still works'); });
  /* Step 9: "?" with the definition + formula on every column (re-applied when a tab re-renders the header) */
  if (window.UIKit && UIKit.help) UIKit.help.headers(document.querySelector('#region table'), 'iv-oi-ema');

  /* ── deep link ─────────────────────────────────────────────────────────── */
  var P = new URLSearchParams(location.search);
  if (P.get('view') === 'stats') RV.view = 'stats';
  var tab = P.get('tab'); if (tab) { var tb = document.querySelector('#tabs button[data-t="' + tab + '"]'); if (tb) tb.click(); }
  loadTable(false).then(function () { if (P.get('symbol')) openChart(P.get('symbol'), Number(P.get('tf')) || 5, P.get('at') ? Number(P.get('at')) : null); });
  window.ivOiEma = { openChart: openChart, closeChart: closeChart, legacyOpen: legacyOpen, columns: COLS.map(function (c) { return c[0]; }), defaultHidden: DEFAULT_HIDDEN, missingTip: MISSING_TIP, sectorCell: sectorCell, ivPctCell: ivPctCell, setSectorMap: setSectorMap };
})();
