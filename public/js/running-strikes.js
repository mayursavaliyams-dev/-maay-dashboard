/* ═══════════════════════════════════════════════════════════════════════════
   running-strikes.js — T182 (owner order 2026-10-13): the "RUNNING STRIKES" filter on /watchlists.html.
   docs/233 §T182.

   DATA   GET /api/running-strikes (S1; read-only, updated per closed candle) →
            { asOf, info:'INFO_ONLY', rule, n, bars, barsWhy, tfMin?, candleCloseAt?, nextCandleCloseAt?,
              rows:[{ contractName, securityId, underlying, expiry, strike, optionType, segment:'INDEX'|'STOCK',
                      runScore (signed 0-10), runningSinceMin, xFromDayLow, r2_30m, ema9Above21, aboveVwap,
                      flow:'BUYING'|'COVERING'|'WRITING'|null, spreadPct, volX, bars, candleCloseAt }] }
          T210 (owner 2026-10-13, route LIVE since S1's 18:17 restart): the live answer is ALWAYS asked first.
            live rows   → shown, no FIXTURE badge (a fixture on screen switches to live on the next poll, no reload);
            ok + rows [] → the server's why on top ("No running strikes yet — <why>") + the sample rows WITH the badge;
            error / 404 / unreadable → the error on top + the sample rows WITH the badge — unless live rows were
            already shown in this page: then those stay ("Not updated: …", their age chip ages).
          ?fixture=1 forces the sample /js/fixtures/running-strikes.json — ALWAYS with a FIXTURE badge.
          The live head (info, rule, bars chip — 'ws-trades' → WS, h5 LOG-ONLY note) is shown even over sample rows.
   SHOWS  exactly what the payload sends: null → "—" (never 0), booleans ✓ / ✗ with screen-reader text,
          the backend's INFO_ONLY + rule text, the bars chip (T141) and the age chip from asOf (T143).
          No CALL/PUT advice: the page computes no direction. The presets only FILTER rows.
   PRESETS  Running ≥ 7 · Running ≥ 8 & Buying   (one "score" group — picking one clears the other)
            Index only · Stocks only              (one "segment" group — picking one clears the other)
          The two groups combine (AND). None picked = every row. Remembered in localStorage (try/catch).
   LIVE   one GET per closed candle (3-min candles live, bars 'ws-trades'): payload nextCandleCloseAt, else candleCloseAt
          + tfMin (default 3), else the next 3-min boundary, + 4 s; paused
          while the tab is hidden (one GET on return). Rows are updated IN PLACE (cell by cell), no rebuild.
   ROW    click → the shared chart drawer (UIKit.openChart) on the contract's PREMIUM candles with
          EMA 9 / EMA 21 / VWAP (the drawer computes the premium's session VWAP — ui-chart.js _vwapOf).
   PHONE  ≤ 600 px: cards (full contract name, Run Score, running since, flow, ↗ Broker).
   No silent catch: every failure goes through window.agCatch. GET only.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';
  if (root.RunningStrikes) return;
  var agCatch = root.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && typeof console !== 'undefined') console.warn('[caught] ' + tag + ': ' + r.last);
    };
    f.counts = {}; root.agCatch = f; return f;
  })();

  var API = '/api/running-strikes';
  var FIXTURE = '/js/fixtures/running-strikes.json';
  var LS = 'ag.runningStrikes.v1';
  var COLS = ['Contract', 'Run Score ±', 'Running since (min)', 'X from day low', 'R² 30m', 'EMA 9>21', 'Above VWAP', 'Flow', 'Spread %', 'Vol x', '↗ Broker'];
  var SORT_LABEL = 'Run Score ±';
  /* live S1 T183 names (docs/255): SHORT_COVERING / LONG_UNWINDING; step-1 COVERING kept for old answers */
  var FLOW = { BUYING: 'Buying', COVERING: 'Covering', SHORT_COVERING: 'Short covering', WRITING: 'Writing', LONG_UNWINDING: 'Long unwinding' };
  var FLOW_CLS = { BUYING: 'buying', COVERING: 'covering', SHORT_COVERING: 'covering', WRITING: 'writing', LONG_UNWINDING: 'unwinding' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null; var n = Number(v); return isFinite(n) ? n : null; }
  function fx(v, d) { var n = num(v); return n === null ? null : n.toFixed(d); }
  var DASH = '<span class="rs-na" title="no data">—</span>';
  function ms(v) {           // ISO / epoch s / epoch ms → ms, or null
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) && v > 0 ? (v < 1e11 ? v * 1000 : v) : null;
    if (/^\d{9,13}$/.test(String(v))) return ms(Number(v));
    var t = Date.parse(v); return isFinite(t) ? t : null;
  }
  /** the answer's time: asOf as sent; without one, the newest row candleCloseAt (the data's own time); else null */
  function asOfIso(p) {
    if (!p) return null;
    var a = ms(p.asOf); if (a) return new Date(a).toISOString();
    var best = null;
    (p.rows || []).forEach(function (r) { var t = ms(r && r.candleCloseAt); if (t && (best === null || t > best)) best = t; });
    return best === null ? null : new Date(best).toISOString();
  }

  /* ── presets ─────────────────────────────────────────────────────────── */
  function segOf(r) { var s = r && r.segment ? String(r.segment).toUpperCase() : ''; return s === 'INDEX' || s === 'IDX' ? 'INDEX' : s === 'STOCK' || s === 'EQUITY' || s === 'STK' ? 'STOCK' : null; }
  var PRESETS = [
    { id: 'r7', label: 'Running ≥ 7', group: 'score', tip: 'Run Score ≥ 7 (the score as sent by the server)', test: function (r) { var s = num(r.runScore); return s !== null && s >= 7; } },
    { id: 'r8b', label: 'Running ≥ 8 & Buying', group: 'score', tip: 'Run Score ≥ 8 AND flow = BUYING (both as sent by the server)', test: function (r) { var s = num(r.runScore); return s !== null && s >= 8 && String(r.flow || '').toUpperCase() === 'BUYING'; } },
    { id: 'idx', label: 'Index only', group: 'seg', tip: 'segment = INDEX', test: function (r) { return segOf(r) === 'INDEX'; } },
    { id: 'stk', label: 'Stocks only', group: 'seg', tip: 'segment = STOCK', test: function (r) { return segOf(r) === 'STOCK'; } }
  ];
  function presetById(id) { for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i]; return null; }
  /** pick / unpick one chip: picking clears the other chip of the same group; unknown ids are dropped */
  function togglePreset(sel, id) {
    var p = presetById(id), cur = (sel || []).filter(function (x) { return !!presetById(x); });
    if (!p) return cur;
    if (cur.indexOf(id) >= 0) return cur.filter(function (x) { return x !== id; });
    return cur.filter(function (x) { return presetById(x).group !== p.group; }).concat(id);
  }
  function applyPresets(rows, sel) {
    var ps = (sel || []).map(presetById).filter(Boolean);
    return (rows || []).filter(function (r) { return ps.every(function (p) { return p.test(r); }); });
  }
  /** Run Score high → low; a missing score sinks to the bottom */
  function sortRows(rows) {
    return (rows || []).slice().sort(function (a, b) {
      var x = num(a.runScore), y = num(b.runScore);
      if (x === y) return 0; if (x === null) return 1; if (y === null) return -1; return y - x;
    });
  }

  /* ── one row → cells ─────────────────────────────────────────────────── */
  function contractObj(r) { return { contractName: r.contractName || null, underlying: r.underlying, expiry: r.expiry, optionType: r.optionType, strike: r.strike, securityId: r.securityId }; }
  function contractText(r) { return window.agContract ? window.agContract.text(contractObj(r)) : String(r.contractName || [r.underlying, r.expiry, r.optionType, r.strike].join(' ')); }
  function keyOf(r) { return r.securityId != null && r.securityId !== '' ? 'sid:' + r.securityId : 'c:' + contractText(r); }
  function contractHtml(r) { return window.agContract ? window.agContract.html(contractObj(r), { broker: false }) : esc(contractText(r)); }
  /** the shared T176 "↗ Broker" button (same markup, same click handler in contract-name.js) */
  function brokerHtml(r) {
    if (!window.agContract) return DASH;
    var m = /<button type="button" class="ag-ctr-brk"[^>]*><\/button>/.exec(window.agContract.html(contractObj(r)));
    return m ? '<span class="ag-ctrw rs-brkw">' + m[0] + '</span>' : DASH;
  }
  function boolHtml(v, yes, no) {
    if (v === true) return '<span class="rs-yes" title="' + esc(yes) + '"><span aria-hidden="true">✓</span><span class="rs-sr">yes</span></span>';
    if (v === false) return '<span class="rs-no" title="' + esc(no) + '"><span aria-hidden="true">✗</span><span class="rs-sr">no</span></span>';
    return DASH;
  }
  function flowHtml(f) {
    if (f == null || f === '') return DASH;
    var k = String(f).toUpperCase(), t = FLOW[k] || String(f);
    return '<span class="rs-flow rs-flow-' + esc(FLOW_CLS[k] || k.toLowerCase()) + '" title="Flow as sent by the server: ' + esc(f) + ' (estimated from OI + premium, information only)">' + esc(t) + '</span>';
  }
  function scoreHtml(r, prev) {
    var s = num(r.runScore);
    if (s === null) return DASH;
    var d = prev != null && num(prev) !== null ? s - num(prev) : null;
    var dh = d !== null && Math.abs(d) >= 0.05 ? ' <small class="rs-d" title="change since the previous candle">' + (d > 0 ? '+' : '−') + Math.abs(d).toFixed(1) + '</small>' : '';
    return '<b class="rs-score ' + (s >= 0 ? 'up' : 'down') + '">' + (s > 0 ? '+' : s < 0 ? '−' : '') + Math.abs(s).toFixed(1) + '</b>' + dh;
  }
  function unit(v, d, u) { var t = fx(v, d); return t === null ? DASH : esc(t) + u; }
  /** the 11 cells of one row, in COLS order (HTML strings; the page escapes every payload value) */
  function cells(r, prev) {
    var since = num(r.runningSinceMin);
    return [
      contractHtml(r) + (r.bars && root.BarsChip && r._barsDiffers ? ' ' + root.BarsChip.html(r.bars, r.barsWhy, { compact: true }) : ''),
      scoreHtml(r, prev),
      since === null ? DASH : String(Math.round(since)),
      unit(r.xFromDayLow, 2, '×'),
      unit(r.r2_30m, 2, ''),
      boolHtml(r.ema9Above21, 'EMA 9 above EMA 21', 'EMA 9 not above EMA 21'),
      boolHtml(r.aboveVwap, 'premium above VWAP', 'premium not above VWAP'),
      flowHtml(r.flow),
      unit(r.spreadPct, 2, '%'),
      unit(r.volX, 1, '×'),
      brokerHtml(r)
    ];
  }
  /** phone card: full name, Run Score, running since, flow, ↗ Broker */
  function cardHtml(r, prev) {
    var since = num(r.runningSinceMin);
    return '<div class="rs-c-name">' + contractHtml(r) + '</div>'
      + '<div class="rs-c-row"><span class="rs-c-k">Run Score</span> ' + scoreHtml(r, prev)
      + '<span class="rs-c-k">Running since</span> ' + (since === null ? DASH : Math.round(since) + ' min')
      + '<span class="rs-c-k">Flow</span> ' + flowHtml(r.flow) + '</div>'
      + '<div class="rs-c-act">' + brokerHtml(r) + '</div>';
  }
  /** row click → the drawer on the contract's premium candles, EMA 9 / 21 + VWAP */
  function chartSpec(r, payload) {
    var tfm = payload && num(payload.tfMin), tf = [1, 3, 5, 15].indexOf(tfm) >= 0 ? String(tfm) : '5';
    var type = String(r.optionType || '').toUpperCase();
    if (!r.underlying || !/^(CE|PE)$/.test(type) || num(r.strike) === null) return null;
    return { symbol: String(r.underlying).toUpperCase(), tf: tf, at: null, layers: 'ema9,ema21,vwap,vol',
      opts: { type: type, strike: r.strike, expiry: r.expiry || null, title: contractText(r), source: 'running-strikes' } };
  }

  /* ── live cadence: one GET per closed candle ─────────────────────────── */
  var SLACK = 4000;
  function nextDelay(p, nowMs, fixture) {
    var now = nowMs == null ? Date.now() : nowMs;
    if (fixture) return 60000;                      // ?fixture=1 (forced sample): re-read each minute
    p = p || {};
    var tf = (num(p.tfMin) || (num(p.tfSec) ? num(p.tfSec) / 60 : null) || 3) * 60000;   // T210: live candles are 3-min
    var t = ms(p.nextCandleCloseAt) || ms(p.next);
    if (!t) {
      var cc = ms(p.candleCloseAt);
      (p.rows || []).forEach(function (r) { var x = ms(r && r.candleCloseAt); if (x && (!cc || x > cc)) cc = x; });
      if (cc) {
        if (now - cc > 3 * tf + SLACK) return 120000;      // the last candle is long gone (market closed): every 2 min
        t = cc + tf;
        while (t + SLACK <= now) t += tf;
      } else { t = Math.floor(now / tf) * tf; if (t + SLACK <= now) t += tf; }   // no candle time sent: this / the next candle close (3-min closes line up with 09:15 IST)
    }
    return Math.max(5000, Math.min(300000, t + SLACK - now));
  }

  /* ── load: the live route, else (404 / ?fixture=1) the fixture ───────── */
  function getJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) { agCatch('running-strikes.parse', e, 'non-JSON body — reported as unreadable'); }
        return { status: r.status, json: j };
      });
    });
  }
  function load(forceFixture) {
    /* T210: kind 'empty' (live ok, rows []) or 'error' (live failed) → sample rows WITH the FIXTURE badge; live = the ok answer */
    var fromFixture = function (why, kind, live) {
      return getJson(FIXTURE).then(function (f) {
        if (!f.json || !Array.isArray(f.json.rows)) {
          if (live) return { ok: true, fixture: false, kind: kind, why: why, live: live, payload: live };   // no sample: the live why alone
          return { ok: false, fixture: true, kind: kind, why: why + ' · sample file unreadable (HTTP ' + f.status + ')' };
        }
        return { ok: true, fixture: true, kind: kind, fixtureWhy: why, why: why, live: live || null, payload: f.json };
      }, function (e) {
        agCatch('running-strikes.fixture', e, 'sample file not reachable');
        if (live) return { ok: true, fixture: false, kind: kind, why: why, live: live, payload: live };
        return { ok: false, fixture: true, kind: kind, why: why };
      });
    };
    if (forceFixture) return fromFixture('?fixture=1 in the address', 'forced', null);
    return getJson(API).then(function (a) {
      if (a.status >= 400 || !a.json || a.json.ok === false || !Array.isArray(a.json.rows)) {
        var why = (a.json && (a.json.why || a.json.reason || a.json.error)) || ('HTTP ' + a.status + (a.json ? ' — no rows[] in the answer' : ' — unreadable answer'));
        return fromFixture('Live data unavailable — ' + why, 'error', null).then(function (r) { r.status = a.status; r.errWhy = why; return r; });
      }
      if (!a.json.rows.length) return fromFixture('No running strikes yet — ' + (a.json.why || 'the server sent 0 rows for this candle'), 'empty', a.json);
      return { ok: true, fixture: false, kind: 'live', payload: a.json, live: a.json };
    }, function (e) {
      agCatch('running-strikes.load', e, 'GET ' + API + ' failed — sample rows shown with the FIXTURE badge');
      var why = 'could not reach the server: ' + ((e && e.message) || e);
      return fromFixture('Live data unavailable — ' + why, 'error', null).then(function (r) { r.errWhy = why; return r; });
    });
  }

  /* ── stored choices (per viewer only) ────────────────────────────────── */
  function readPrefs() {
    try { var o = JSON.parse(root.localStorage.getItem(LS) || 'null'); if (o && typeof o === 'object') return { on: o.on !== false, presets: togglePresetsClean(o.presets) }; }
    catch (e) { agCatch('running-strikes.prefs.read', e, 'storage blocked (private window / cleared site data): defaults used'); }
    return { on: true, presets: [] };
  }
  function togglePresetsClean(a) { var out = []; (Array.isArray(a) ? a : []).forEach(function (id) { if (out.indexOf(id) < 0) out = togglePreset(out, id); }); return out; }
  function writePrefs(p) {
    try { root.localStorage.setItem(LS, JSON.stringify({ on: p.on, presets: p.presets })); }
    catch (e) { agCatch('running-strikes.prefs.write', e, 'storage blocked: the choice is not remembered for the next visit'); }
  }

  /** T210: the backend's H5 block as a small LOG-ONLY note — its own words (rule, verdict, why), nothing computed */
  function h5Html(h) {
    if (!h || typeof h !== 'object') return '';
    var e = h.events || {};
    return '<b>' + esc(h.hypothesis || 'H5') + ' ' + esc(h.info || 'LOG-ONLY') + '</b> (a logged test, not a signal): '
      + (h.rule ? esc(h.rule) : '<span class="rs-na">no rule text sent</span>')
      + ' · verdict ' + (h.verdict ? esc(h.verdict) : '—') + (h.why ? ' — ' + esc(h.why) : '')
      + (num(e.opened) !== null ? ' · events opened ' + esc(e.opened) + ', resolved ' + (num(e.resolved) !== null ? esc(e.resolved) : '—') : '');
  }

  /* ── the panel ───────────────────────────────────────────────────────── */
  function mount(opts) {
    opts = opts || {};
    var $ = function (id) { return document.getElementById(id); };
    var card = $('rsCard'), toggle = $('rsToggle');
    if (!card || !toggle) return null;
    var forceFixture = /(?:^|[?&])fixture=1(?:&|$)/.test(location.search);
    var S = { prefs: readPrefs(), payload: null, live: null, kind: null, fixture: false, fixtureWhy: '', rows: [], prev: {}, map: {}, timer: null, T: null, seq: 0, lastErr: null, gotAt: 0, byKey: {} };
    var tbody = $('rsRows'), cardsBox = $('rsCards');

    /* chips */
    $('rsPresets').innerHTML = PRESETS.map(function (p) {
      return '<button type="button" class="rs-chip" data-p="' + p.id + '" aria-pressed="false" title="' + esc(p.tip) + '">' + esc(p.label) + '</button>';
    }).join('') + '<button type="button" class="rs-chip rs-clear" data-p="" title="Show every row">All</button>';
    $('rsPresets').addEventListener('click', function (e) {
      var b = e.target.closest('button.rs-chip'); if (!b) return;
      S.prefs.presets = b.dataset.p ? togglePreset(S.prefs.presets, b.dataset.p) : [];
      writePrefs(S.prefs); paintChips(); render();
    });
    function paintChips() {
      [].forEach.call($('rsPresets').querySelectorAll('button.rs-chip'), function (b) {
        var on = b.dataset.p ? S.prefs.presets.indexOf(b.dataset.p) >= 0 : !S.prefs.presets.length;
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    function paintToggle() {
      toggle.setAttribute('aria-pressed', S.prefs.on ? 'true' : 'false');
      toggle.classList.toggle('on', S.prefs.on);
      card.hidden = !S.prefs.on;
    }
    toggle.addEventListener('click', function () {
      S.prefs.on = !S.prefs.on; writePrefs(S.prefs); paintToggle();
      if (S.prefs.on) tick(); else stop();
    });

    /* table: the shared helper (sort by header, CSV, columns); Run Score high → low by default */
    $('rsHead').innerHTML = '<tr>' + COLS.map(function (c) { return '<th scope="col">' + esc(c) + '</th>'; }).join('') + '</tr>';
    if (root.UIKit && root.UIKit.table) {
      root.UIKit.table($('rsTable'), { key: 'watchlists-running', sort: 'dom', stick: 1, toolbar: $('rsTools'),
        rowChart: function (tr) { var r = S.byKey && S.byKey[tr.getAttribute('data-k')]; return r ? chartSpec(r, S.payload) : null; } })
        .then(function (T) { S.T = T; if (T) { if (!T.sort) T.sort = { label: SORT_LABEL, dir: -1 }; T.decorate(); } })
        .catch(function (e) { agCatch('running-strikes.table', e); });
    }
    function openRow(r) {
      var sp = chartSpec(r, S.payload);
      if (!sp) { note('No chart: this row has no underlying / CE-PE / strike.', true); return; }
      if (root.UIKit && root.UIKit.openChart) root.UIKit.openChart(sp.symbol, sp.tf, sp.at, sp.layers, sp.opts).catch(function (e) { agCatch('running-strikes.chart', e); });
    }
    /* a click on a row when the shared table helper is not there (it handles rows itself once loaded) */
    tbody.addEventListener('click', function (e) {
      if (S.T || e.target.closest('a,button,input,select,label,summary')) return;
      var tr = e.target.closest('tr[data-k]'); if (tr && S.byKey[tr.getAttribute('data-k')]) openRow(S.byKey[tr.getAttribute('data-k')]);
    });
    cardsBox.addEventListener('click', function (e) {
      if (e.target.closest('a,button,input,select,label,summary')) return;
      var c = e.target.closest('[data-k]'); if (c && S.byKey[c.getAttribute('data-k')]) openRow(S.byKey[c.getAttribute('data-k')]);
    });
    cardsBox.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.target.closest('button')) return;
      var c = e.target.closest('[data-k]'); if (c && S.byKey[c.getAttribute('data-k')]) { e.preventDefault(); openRow(S.byKey[c.getAttribute('data-k')]); }
    });

    function note(msg, bad, plain) { var n = $('rsNote'); n.className = 'note' + (msg ? (bad ? ' bad' : plain ? ' rs-why' : ' ok') : ''); n.textContent = msg || ''; }
    function paintHead() {
      var p = S.live || S.payload || {};   // T210: the live head (info, rule, bars, h5) even over sample rows
      var info = p.info || 'INFO_ONLY';
      $('rsInfo').innerHTML = '<span class="tag rs-info" title="' + esc(p.rule || 'The server sent no rule text.') + '">' + esc(info) + '</span>';
      $('rsFix').innerHTML = S.fixture ? '<span class="tag no rs-fixbadge" title="' + esc('Sample rows from ' + FIXTURE + ' — not live data, not a signal. ' + S.fixtureWhy) + '">FIXTURE</span>' : '';
      var bp = root.BarsChip ? (root.BarsChip.of(p) ? p : root.BarsChip.pick(p.rows || [])) : null;
      $('rsBars').innerHTML = bp && root.BarsChip ? root.BarsChip.of(bp) : '';
      $('rsRule').innerHTML = '<b>Rule (from the server):</b> ' + (p.rule ? esc(p.rule) : '<span class="rs-na">the server sent no rule text</span>')
        + (S.fixture ? ' <span class="rs-fixwhy">· FIXTURE: ' + esc(S.fixtureWhy) + '</span>' : '');
      if ($('rsH5')) $('rsH5').innerHTML = h5Html(p.h5);
      paintAge();
    }
    function ageDesc() {
      var p = S.payload; if (!p || !root.AgeChip) return null;
      return root.AgeChip.describe({ computedAt: asOfIso(p), stale: p.stale === true, maxAgeSec: num(p.maxAgeSec) }, 200);
    }
    function paintAge() {
      var d = ageDesc();
      $('rsAge').innerHTML = d ? root.AgeChip.chipHtml(d) : '';
    }

    function render() {
      var p = S.payload;
      if (!p) return;
      /* live before the first closed 3-min candle: rows [] + why, no asOf → the server's words, not "no age" */
      if (!(p.rows || []).length && p.why) {
        S.byKey = {}; Object.keys(S.map).forEach(function (k) { delete S.map[k]; });
        $('rsCount').textContent = '0 shown of 0';
        tbody.innerHTML = '<tr class="rs-empty"><td colspan="11" class="muted">' + esc('No running strikes yet — ' + p.why) + '</td></tr>';
        cardsBox.innerHTML = '<div class="muted rs-empty">' + esc('No running strikes yet — ' + p.why) + '</div>';
        if (S.T) S.T.decorate();
        return;
      }
      var d = ageDesc();
      if (d && d.state === 'noage') { tbody.innerHTML = '<tr><td colspan="11" class="muted">The answer carries no asOf, so its age cannot be told — not shown.</td></tr>'; cardsBox.innerHTML = ''; S.map = {}; return; }
      var head = p.bars;
      var all = (p.rows || []).map(function (r) { var o = Object.assign({}, r); o._barsDiffers = !!(r.bars && head && r.bars !== head); return o; });
      S.byKey = {}; all.forEach(function (r) { S.byKey[keyOf(r)] = r; });
      var rows = sortRows(applyPresets(all, S.prefs.presets));
      $('rsCount').textContent = rows.length + ' shown of ' + all.length + (num(p.n) !== null && num(p.n) !== all.length ? ' (server n = ' + p.n + ')' : '') + (S.prefs.presets.length ? ' · filters: ' + S.prefs.presets.map(function (id) { return presetById(id).label; }).join(' + ') : '');
      /* in place: a known row keeps its <tr> / card; only cells whose HTML changed are rewritten */
      var keep = {};
      rows.forEach(function (r) {
        var k = keyOf(r), prev = S.prev[k], c = cells(r, prev), ch = cardHtml(r, prev), m = S.map[k];
        keep[k] = 1;
        if (!m) {
          var tr = document.createElement('tr'); tr.setAttribute('data-k', k); tr.className = 'rs-row';
          tr.innerHTML = c.map(function (h, i) { return '<td class="rs-c' + i + '">' + h + '</td>'; }).join('');
          var cd = document.createElement('div'); cd.className = 'rs-card'; cd.setAttribute('data-k', k); cd.setAttribute('tabindex', '0'); cd.setAttribute('role', 'button');
          cd.setAttribute('aria-label', 'Open the premium chart of ' + contractText(r)); cd.innerHTML = ch;
          m = S.map[k] = { tr: tr, card: cd, c: c, ch: ch };
        } else {
          c.forEach(function (h, i) { if (m.c[i] !== h && m.tr.cells[i]) { m.tr.cells[i].innerHTML = h; m.tr.cells[i].classList.add('rs-flash'); } });
          if (m.ch !== ch) m.card.innerHTML = ch;
          m.c = c; m.ch = ch;
        }
      });
      Object.keys(S.map).forEach(function (k) { if (!keep[k]) { var m = S.map[k]; if (m.tr.parentNode) m.tr.parentNode.removeChild(m.tr); if (m.card.parentNode) m.card.parentNode.removeChild(m.card); delete S.map[k]; } });
      [].slice.call(tbody.children).forEach(function (x) { if (!x.hasAttribute('data-k')) tbody.removeChild(x); });   // loading / empty lines
      [].slice.call(cardsBox.children).forEach(function (x) { if (!x.hasAttribute('data-k')) cardsBox.removeChild(x); });
      /* order: Run Score high → low (cards always; the table until the viewer sorts another column — then the helper sorts) */
      var userSorted = S.T && S.T.sort && !(S.T.sort.label === SORT_LABEL && S.T.sort.dir < 0);
      var wantTr = rows.map(function (r) { return S.map[keyOf(r)].tr; }), wantCd = rows.map(function (r) { return S.map[keyOf(r)].card; });
      var inOrder = function (box, want) { var kids = [].filter.call(box.children, function (x) { return x.hasAttribute('data-k'); }); if (kids.length !== want.length) return false; for (var i = 0; i < want.length; i++) if (kids[i] !== want[i]) return false; return true; };
      if (userSorted) wantTr.forEach(function (tr) { if (!tr.parentNode) tbody.appendChild(tr); });      // the helper re-sorts on decorate()
      else if (!inOrder(tbody, wantTr)) wantTr.forEach(function (tr) { tbody.appendChild(tr); });        // moved, never rebuilt
      if (!inOrder(cardsBox, wantCd)) wantCd.forEach(function (cd) { cardsBox.appendChild(cd); });
      if (!rows.length) {
        var why = all.length ? 'No row passes the chosen filters (' + S.prefs.presets.map(function (id) { return presetById(id).label; }).join(' + ') + ').' : 'The server sent 0 running strikes for this candle.';
        tbody.insertAdjacentHTML('beforeend', '<tr class="rs-empty"><td colspan="11" class="muted">' + esc(why) + '</td></tr>');
        cardsBox.insertAdjacentHTML('beforeend', '<div class="muted rs-empty">' + esc(why) + '</div>');
      }
      if (S.T) S.T.decorate();
      setTimeout(function () { [].forEach.call(card.querySelectorAll('.rs-flash'), function (x) { x.classList.remove('rs-flash'); }); }, 900);
    }

    function stop() { if (S.timer) { clearTimeout(S.timer); S.timer = null; } }
    function schedule() {
      stop();
      if (!S.prefs.on || document.hidden) return;            // hidden tab: no GET until it is visible again
      /* T210: sample rows on screen → time the next GET from the LIVE answer (or the next 3-min close), never the sample's old candle */
      S.timer = setTimeout(tick, nextDelay(S.fixture ? (S.live || {}) : S.payload, Date.now(), forceFixture));
    }
    function tick() {
      stop();
      if (!S.prefs.on) return;
      var my = ++S.seq;
      return load(forceFixture).then(function (res) {
        if (my !== S.seq) return;
        if (res.ok && res.kind === 'error' && S.payload && !S.fixture) {
          /* live rows were shown in this page: keep them (their age chip ages) rather than swap in sample rows */
          S.lastErr = res.errWhy || res.why;
          note('Not updated: ' + S.lastErr + ' — the rows below are from the last live answer (see their age).', true);
        } else if (!res.ok) {
          S.lastErr = res.why;
          note('Not updated: ' + res.why + (S.payload ? ' — the rows below are from the last answer (see their age).' : ''), true);
          if (!S.payload) { tbody.innerHTML = '<tr class="rs-empty"><td colspan="11" class="muted">' + esc('No data: ' + res.why) + '</td></tr>'; cardsBox.innerHTML = '<div class="muted rs-empty">' + esc('No data: ' + res.why) + '</div>'; }
        } else {
          if (S.fixture !== !!res.fixture) S.prev = {};       // sample ↔ live: no score change across sources
          else if (S.payload && S.payload !== res.payload) (S.payload.rows || []).forEach(function (r) { S.prev[keyOf(r)] = r.runScore; });
          S.payload = res.payload; S.fixture = !!res.fixture; S.fixtureWhy = res.fixtureWhy || ''; S.live = res.live || null; S.kind = res.kind || null; S.lastErr = res.kind === 'error' ? (res.errWhy || res.why) : null; S.gotAt = Date.now();
          /* the why / error text sits ABOVE the rows; live rows clear it */
          note(res.kind === 'empty' || res.kind === 'error' ? res.why + (res.fixture ? ' · the rows below are SAMPLE rows (FIXTURE), not live data.' : '') : '', res.kind === 'error', res.kind === 'empty');
          paintHead(); render();
        }
        schedule();
      });
    }
    document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else if (S.prefs.on) tick(); });
    setInterval(function () { if (!document.hidden && S.payload) paintAge(); }, 10000);

    paintChips(); paintToggle();
    if (S.prefs.on) tick();
    return { state: S, tick: tick, render: render };
  }

  root.RunningStrikes = { COLS: COLS, PRESETS: PRESETS, SORT_LABEL: SORT_LABEL, togglePreset: togglePreset, applyPresets: applyPresets, sortRows: sortRows,
    cells: cells, cardHtml: cardHtml, h5Html: h5Html, chartSpec: chartSpec, nextDelay: nextDelay, contractText: contractText, keyOf: keyOf, load: load, segOf: segOf, mount: mount, asOfIso: asOfIso };
})(typeof window !== 'undefined' ? window : this);
