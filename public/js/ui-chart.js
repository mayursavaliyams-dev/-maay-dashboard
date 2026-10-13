/* ═══════════════════════════════════════════════════════════════════════════
   ui-chart.js — THE one chart component (UI Step 4, docs/231-SHARED-CHART-AND-TABLES.md)

   OPEN IT
     UIKit.openChart(symbol, tf, at, layers, opts)      (ui-kit.js loads this file on first use)
       symbol  'RELIANCE' | 'NIFTY' …
       tf      '1' | '3' | '5' | '15' | 'D'             (default '5')
       at      epoch seconds (or ms) of a candle → the drawer opens ON that candle (asOf mode)
       layers  'ema9,ema21,vwap,…' or an array; null = defaults
       opts    { type:'CE'|'PE', strike, expiry }        an option contract instead of the underlying
               { markers:[{t, kind, text, dir:'up'|'down'}] }   page markers (cross, mismatch, writing,
                                                         news, buzz, milestone, reversal — any kind)
               { sideHtml:'…' }                          the page's own detail, shown under the chart
               { title:'…', source:'…' }
     A side drawer on a desktop, a full sheet on a phone (≤ 600 px).
     Deep link: the host page's hash  #chart=SYM&tf=5&at=…&layers=…  re-opens it;
     the "Full page" link is /chart-any.html?symbol=&tf=&at=&layers= (same params).

   DATA — existing endpoints only, nothing new on the server:
     /api/chart/candles             candles, volume, EMA 9/21/50 (1/3/5/15 m; an option via type/strike/expiry)
     /api/chart/daily               daily bars (1/2/5/12 years) from end-of-day files on disk (S1, 2026-10-10 night).
                                    Stock prices are RAW (not split-adjusted): "suspects" = possible split/bonus days,
                                    drawn as markers and said in the info line; "gaps" = missing sessions, never filled.
                                    EMA 9/21/50 on D are computed here from those closes (standard EMA, causal).
     /api/autochart?tf=D&candles=1  daily bars for an OPTION contract (no end-of-day files exist for contracts)
     /api/iv-oi-ema/chart/:sym      VWAP ± bands, the scanner's stored EMA 9×21 crosses, OI walls (3/5/15 m)
     /api/writing-flow/chart        writing zones + events (3/5/15 m, the underlying)  via /js/writing-overlay.js
     /api/iv-oi-ema/option/:sym     ATM CE / PE premium pane (falls back to /api/chart/universe + candles)

   AUTO CHART PACK BAR (T30, docs/233 §T30, /js/autochart-pack.js)
     Four labelled switches under the layer chips, remembered in localStorage: EMA ribbon 9/21/50/200 (computed
     here from the bars on screen), trendlines + fib (/api/autochart, the same layers as the Auto chips),
     supply/demand zones (no S1 API yet: visible, DISABLED, 'waiting for S1 API'). Host page ?fixture=1 →
     bars + drawings from /js/fixtures/autochart-pack.json with a FIXTURE badge. No look-ahead: a drawing
     confirmed after the last bar on screen is not drawn. Drawings are not signals.
     Fifth switch (T56, docs/233 §T56): High-Low zones from /api/highlow/zones (S1 T43) — drawn as sent, never one
     confirmed after the last bar shown, INFO ONLY badge with the payload's verdict; 'no zones' / 'unavailable' when
     the payload has none / the API answers 4xx-5xx. Default OFF, remembered with the other switches.

   HONESTY
     · Nothing is drawn from a missing value: a layer with no data says why in the info line, it is never
       a flat line or a zero. An index has no volume, so it has no VWAP — said, not drawn.
     · An OPTION contract (opts.type) gets VWAP of its own premium (T182, docs/233 §T182): session VWAP computed here
       from the contract's candles + volume (_vwapOf); no volume → "not drawn", never a flat line.
     · "As of" hides every candle after the focus candle. The indicators are causal (EMA, session VWAP),
       so the bars before it are exactly what was known then.
     · Daily bars come from 20 calendar days of 1-minute data; for a STOCK the feed stops at 15:15, so a
       daily close/high/low is short of the last 15 minutes — a badge says so.
     · Writing overlays are "estimated from OI + premium". INFO_ONLY. Paper / research. No order path.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  /* T141: the SAMPLED / WS / OFFICIAL chip (/js/bars-chip.js) — this drawer opens on pages that may not load it,
     so it is loaded here once; until it arrives the chip is simply absent (no label is guessed). */
  if (!window.BarsChip && document.head && !document.querySelector('script[src^="/js/bars-chip.js"]')) {
    var bcs = document.createElement('script'); bcs.src = '/js/bars-chip.js'; document.head.appendChild(bcs);
  }
  function barsChip(p, o) { return window.BarsChip ? window.BarsChip.of(p, o) : ''; }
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
  if (window.UIChart) return;

  var IST = 19800;
  var LAYERS = [
    { id: 'ema9', t: 'EMA 9' }, { id: 'ema21', t: 'EMA 21' }, { id: 'ema50', t: 'EMA 50' },
    { id: 'vwap', t: 'VWAP ±bands' }, { id: 'vol', t: 'Volume' }, { id: 'markers', t: 'Markers' },
    { id: 'walls', t: 'OI walls' }, { id: 'writing', t: 'Writing' }, { id: 'premium', t: 'Premium pane' },
    /* Auto Chart Pack (docs/223, /api/autochart) — INFO ONLY drawings, computed on the server from closed candles */
    { id: 'crosses', t: 'Auto: EMA crosses' }, { id: 'pivots', t: 'Auto: pivots' }, { id: 'zigzag', t: 'Auto: zigzag' },
    { id: 'trendlines', t: 'Auto: trendlines' }, { id: 'fib', t: 'Auto: fib' }, { id: 'cpr', t: 'Auto: CPR' }
  ];
  var AUTO = ['crosses', 'pivots', 'zigzag', 'trendlines', 'fib', 'cpr'];
  var DEFAULT_LAYERS = ['ema9', 'ema21', 'vol', 'markers', 'walls'];
  var TFS = [['1', '1m'], ['3', '3m'], ['5', '5m'], ['15', '15m'], ['D', 'D']];
  var YEARS = [1, 2, 5, 12];          // the daily range chooser (/api/chart/daily years=1..12; default 2)
  var MK = {                     // marker kind → colour token, shape
    cross: 'info', mismatch: 'orange', writing: 'orange', news: 'blue', buzz: 'violet',
    milestone: 'amber', reversal: 'cyan', alert: 'amber', focus: 'amber'
  };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ok(v) { return v !== null && v !== undefined && v !== '' && isFinite(v); }
  function f2(v, d) { return ok(v) ? Number(v).toLocaleString('en-IN', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }) : '—'; }
  function sec(t) { t = Number(t); return t > 1e12 ? Math.floor(t / 1000) : Math.floor(t); }
  function istDate(s) { return new Date((s + IST) * 1000).toISOString().slice(0, 10); }
  function istHM(s) { return new Date((s + IST) * 1000).toISOString().slice(11, 16); }
  function istDT(s) { return new Date((s + IST) * 1000).toISOString().slice(5, 16).replace('T', ' '); }
  function normTf(tf) { tf = String(tf == null ? '5' : tf).toUpperCase(); return tf === 'D' || tf === '1D' || tf === 'DAY' ? 'D' : (['1', '3', '5', '15'].indexOf(tf) >= 0 ? tf : '5'); }
  function tfSec(tf) { return tf === 'D' ? 86400 : Number(tf) * 60; }
  function parseLayers(l) {
    if (l == null || l === '') return DEFAULT_LAYERS.slice();
    var a = Array.isArray(l) ? l : String(l).split(',');
    var ids = LAYERS.map(function (x) { return x.id; });
    return a.map(function (x) { return String(x).trim().toLowerCase(); }).filter(function (x) { return ids.indexOf(x) >= 0; });
  }

  /* ── scripts this component needs, loaded once ─────────────────────────── */
  var loading = {};
  function need(src, test) {
    if (test()) return Promise.resolve();
    if (loading[src]) return loading[src];
    loading[src] = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src; s.async = true;
      s.onload = function () { res(); }; s.onerror = function () { delete loading[src]; rej(new Error('could not load ' + src)); };
      document.head.appendChild(s);
    });
    return loading[src];
  }
  /* Lightweight Charts v4.2.3 ships at /vendor and /js (byte-identical). Kept at v4: every chart page
     here is written against the v4 API (addCandlestickSeries, setMarkers); no CDN v5 is added. */
  function needLW() { return need('/vendor/lightweight-charts.js', function () { return !!window.LightweightCharts; }); }
  function needAuto() { return need('/js/autochart-layers.js', function () { return !!window.agAutoChart; }); }
  function needPack() { return need('/js/autochart-pack.js', function () { return !!window.agAutoPack; }); }
  function needWriting() { return need('/js/writing-overlay.js', function () { return !!window.agWriting; }); }

  function getJ(u) {
    return fetch(u, { cache: 'no-store' }).then(function (r) {
      return r.text().then(function (t) {
        var j = null; try { j = JSON.parse(t); } catch (e) { agCatch('ui-chart.json', e, 'not JSON: the next line reports it as HTTP status (not JSON)'); }
        if (!j) return { ok: false, status: r.status, error: r.status === 404 ? 'endpoint not found (404)' : 'HTTP ' + r.status + ' (not JSON)' };
        if (!r.ok && j.ok !== false) j.ok = false;
        if (!r.ok && !j.error) j.error = 'HTTP ' + r.status;
        return j;
      });
    }).catch(function (e) { return { ok: false, error: 'could not reach the server: ' + e.message }; });
  }

  /* ── colours: the token value actually painted (a probe resolves var(), color-mix, light/dark) ── */
  var probe = null;
  function col(token, fallback) {
    if (!probe) { probe = document.createElement('span'); probe.style.display = 'none'; document.body.appendChild(probe); }
    probe.style.color = ''; probe.style.color = 'var(--' + token + ', ' + (fallback || '#888') + ')';
    return getComputedStyle(probe).color || fallback;
  }
  function alpha(rgb, a) {
    var m = /rgba?\(([^)]+)\)/.exec(rgb || ''); if (!m) return rgb;
    var p = m[1].split(/[ ,/]+/).filter(Boolean);
    return 'rgba(' + p[0] + ',' + p[1] + ',' + p[2] + ',' + a + ')';
  }
  function palette() {
    return { text: col('muted', '#8291a8'), grid: alpha(col('border', '#1a2536'), 0.55), border: col('border', '#1a2536'),
      up: col('green', '#26d0a0'), down: col('red', '#ff5470'), e9: col('amber', '#ffc24b'), e21: col('blue', '#5b9cff'),
      e50: col('orange', '#ff8c42'), e200: col('cyan', '#3ad0e0'), vwap: col('violet', '#a78bff'), info: col('info', '#5b9cff'), cyan: col('cyan', '#3ad0e0'),
      amber: col('amber', '#ffc24b'), orange: col('orange', '#ff8c42'), blue: col('blue', '#5b9cff'), violet: col('violet', '#a78bff'),
      focus: col('warn-solid', '#ffc24b') };
  }

  /* ── state ─────────────────────────────────────────────────────────────── */
  var ST = { pack: { ribbon: false, trendlines: false, fib: false, zones: false, hlzones: false }, packInit: false, explicitLayers: false,
    fixture: /[?&]fixture=1(&|$)/.test(location.search),
    sym: null, tf: '5', at: null, layers: [], opts: {}, asOf: false, seq: 0, data: null, open: false, lastFocus: null, years: 2 };
  var CH = { main: null, prem: null, s: {} };

  /* ── DOM (built once, on first open) ───────────────────────────────────── */
  var $ = function (id) { return document.getElementById(id); };
  function build() {
    if ($('uicDrawer')) return;
    var scrim = document.createElement('div'); scrim.className = 'uic-scrim'; scrim.id = 'uicScrim'; scrim.hidden = true;
    var d = document.createElement('aside'); d.className = 'uic-drawer'; d.id = 'uicDrawer'; d.hidden = true;
    d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'uicTitle');
    d.innerHTML = ''
      + '<div class="uic-hd">'
      +   '<b class="uic-title" id="uicTitle">—</b><span id="uicKind"></span>'
      +   '<div class="uic-seg" id="uicTf" role="group" aria-label="Timeframe">' + TFS.map(function (t) { return '<button type="button" data-v="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>'
      +   '<div class="uic-seg" id="uicYears" role="group" aria-label="Daily range" hidden>' + YEARS.map(function (y) { return '<button type="button" data-y="' + y + '" title="' + y + ' year' + (y > 1 ? 's' : '') + ' of daily bars">' + y + 'y</button>'; }).join('') + '</div>'
      +   '<label class="uic-asof" title="Hide every candle after the focus candle — what was known at that moment"><input type="checkbox" id="uicAsOf"> As of</label>'
      +   '<a class="uic-btn" id="uicFull" href="/chart-any.html" target="_blank" rel="noopener" title="Open this chart as a full page (same symbol, timeframe, candle and layers)">Full page ↗</a>'
      +   '<button type="button" class="uic-btn uic-x" id="uicClose" aria-label="Close chart (Esc)" title="Close (Esc)">✕</button>'
      + '</div>'
      + '<div class="uic-layers" id="uicLayers" role="group" aria-label="Chart layers">' + LAYERS.map(function (l) { return '<label class="uic-chip" data-l="' + l.id + '"><input type="checkbox" value="' + l.id + '"> ' + esc(l.t) + '</label>'; }).join('') + '</div>'
      + '<div class="uic-pack" id="uicPack" role="group" aria-label="Auto Chart Pack"></div>'
      + '<div class="uic-info" id="uicInfo" aria-live="polite">—</div>'
      + '<div class="uic-charts" id="uicCharts">'
      +   '<div class="uic-main" id="uicMain"><div class="uic-legend" id="uicLegend"></div><div class="uic-msg" id="uicMsg" hidden></div></div>'
      +   '<div class="uic-prem" id="uicPrem" hidden><div class="uic-legend" id="uicPremLegend"></div></div>'
      + '</div>'
      + '<details class="uic-side" id="uicSideBox" open hidden><summary>Details</summary><div id="uicSide"></div></details>'
      + '<div class="uic-foot" id="uicFoot"></div>';
    document.body.appendChild(scrim); document.body.appendChild(d);
    scrim.addEventListener('click', close);
    $('uicClose').addEventListener('click', close);
    [].forEach.call(d.querySelectorAll('#uicTf button'), function (b) {
      b.addEventListener('click', function () { if (ST.tf !== b.dataset.v) { ST.tf = b.dataset.v; sync(); load(); } });
    });
    [].forEach.call(d.querySelectorAll('#uicYears button'), function (b) {
      b.addEventListener('click', function () { var y = Number(b.dataset.y); if (ST.years !== y) { ST.years = y; sync(); load(); } });
    });
    [].forEach.call(d.querySelectorAll('#uicLayers input'), function (i) {
      i.addEventListener('change', function () {
        var had = ST.layers.slice();
        ST.layers = [].filter.call(d.querySelectorAll('#uicLayers input'), function (x) { return x.checked; }).map(function (x) { return x.value; });
        layersChanged(had);
      });
    });
    $('uicAsOf').addEventListener('change', function () { ST.asOf = $('uicAsOf').checked; sync(); if (autoOn()) load(); else draw(); });
    document.addEventListener('keydown', function (e) {
      if (!ST.open) return;
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
      if (e.key === 'Tab') {                                     // keep focus inside the dialog
        var f = [].filter.call(d.querySelectorAll('a[href],button,input,summary'), function (x) { return x.offsetParent !== null && !x.disabled; });
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { f[f.length - 1].focus(); e.preventDefault(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { f[0].focus(); e.preventDefault(); }
      }
    }, true);
    window.addEventListener('uikit:theme', function () { if (ST.open) draw(); });
  }

  /* a layer chip or a pack switch changed ST.layers: writing, premium and auto fetch their data the first time */
  function layersChanged(had) {
    ST.pack.trendlines = ST.layers.indexOf('trendlines') >= 0; ST.pack.fib = ST.layers.indexOf('fib') >= 0;
    if (window.agAutoPack) agAutoPack.save(ST.pack);
    sync();
    var added = ST.layers.filter(function (x) { return had.indexOf(x) < 0; });
    var autoNew = !ST.fixture && added.some(function (x) { return AUTO.indexOf(x) >= 0; }) && !(ST.data && ST.data.auto && ST.data.autoKey === autoKey());
    if ((added.indexOf('writing') >= 0 && !(ST.data && ST.data.writing)) || (added.indexOf('premium') >= 0 && !(ST.data && ST.data.prem)) || autoNew) load();
    else draw();
  }
  /* the Auto Chart Pack bar: built once agAutoPack is loaded; its switches follow ST.pack */
  function buildPack() {
    var box = $('uicPack'); if (!box || box.childElementCount || !window.agAutoPack) return;
    box.innerHTML = agAutoPack.barHtml(esc);
    [].forEach.call(box.querySelectorAll('input'), function (i) {
      i.addEventListener('change', function () {
        var id = i.value, had = ST.layers.slice();
        ST.pack[id] = i.checked;
        if (id === 'trendlines' || id === 'fib') {
          if (i.checked && ST.layers.indexOf(id) < 0) ST.layers.push(id);
          if (!i.checked) ST.layers = ST.layers.filter(function (x) { return x !== id; });
          layersChanged(had);
        } else { agAutoPack.save(ST.pack); draw(); }
      });
    });
  }
  /* first load after open(): the remembered switches; an explicit layers= list (deep link) wins for trendlines / fib */
  function initPack() {
    if (ST.packInit || !window.agAutoPack) return;
    ST.packInit = true;
    var saved = agAutoPack.load();
    if (saved) {
      ST.pack.ribbon = saved.ribbon; ST.pack.zones = saved.zones; ST.pack.hlzones = saved.hlzones;
      if (!ST.explicitLayers) ['trendlines', 'fib'].forEach(function (id) {
        var on = ST.layers.indexOf(id) >= 0;
        if (saved[id] && !on) ST.layers.push(id);
        if (!saved[id] && on) ST.layers = ST.layers.filter(function (x) { return x !== id; });
      });
    }
    ST.pack.trendlines = ST.layers.indexOf('trendlines') >= 0; ST.pack.fib = ST.layers.indexOf('fib') >= 0;
    sync();
  }
  function syncPack(avail) {
    var box = $('uicPack'); if (!box) return;
    [].forEach.call(box.querySelectorAll('.uic-sw'), function (l) {
      var id = l.dataset.p, i = l.querySelector('input'), a = avail[id] || { enabled: false, why: agAutoPack.WAIT };
      i.disabled = !a.enabled; i.checked = a.enabled && !!ST.pack[id];
      i.setAttribute('aria-checked', i.checked ? 'true' : 'false');
      l.classList.toggle('off', !a.enabled);
      l.querySelector('.uic-sw-why').textContent = a.enabled ? '' : ' — ' + a.why;
      l.title = (agAutoPack.PACK.filter(function (p) { return p.id === id; })[0] || {}).tip + ' · ' + (a.detail || a.why);
    });
  }

  /* the toolbar + URL follow the state */
  function sync() {
    [].forEach.call(document.querySelectorAll('#uicTf button'), function (b) { var on = b.dataset.v === ST.tf; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    [].forEach.call(document.querySelectorAll('#uicLayers input'), function (i) { i.checked = ST.layers.indexOf(i.value) >= 0; });
    var yrs = $('uicYears'); yrs.hidden = ST.tf !== 'D' || !!(ST.opts && ST.opts.type);
    [].forEach.call(document.querySelectorAll('#uicYears button'), function (b) { var on = Number(b.dataset.y) === ST.years; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    var asof = $('uicAsOf'); asof.checked = ST.asOf; asof.disabled = !ST.at; asof.parentNode.classList.toggle('off', !ST.at);
    var o = ST.opts || {};
    var q = 'symbol=' + encodeURIComponent(ST.sym) + '&tf=' + ST.tf + (ST.tf === 'D' && ST.years !== 2 ? '&years=' + ST.years : '') + (ST.at ? '&at=' + ST.at : '') + '&layers=' + ST.layers.join(',')
      + (o.type ? '&type=' + o.type + '&strike=' + encodeURIComponent(o.strike) + (o.expiry ? '&expiry=' + encodeURIComponent(o.expiry) : '') : '');
    $('uicFull').href = '/chart-any.html?' + q + (ST.layers.indexOf('writing') >= 0 ? '&overlays=writing' : '');
    /* deep link on the host page: a hash, so it never collides with the page's own ?symbol= / ?tf= / ?at= */
    try { history.replaceState(history.state, '', location.pathname + location.search + '#chart=' + q.replace(/^symbol=/, '') + (ST.asOf ? '&asof=1' : '')); } catch (e) { agCatch('ui-chart.history', e, 'history.replaceState refused (sandboxed frame): no #chart= deep link, the drawer still works'); }
  }

  /* ── open / close ──────────────────────────────────────────────────────── */
  function open(symbol, tf, at, layers, opts) {
    symbol = String(symbol || '').trim().toUpperCase();
    if (!symbol) return Promise.resolve(false);
    build();
    opts = opts || {};
    ST.sym = symbol; ST.tf = normTf(tf); ST.at = ok(at) && Number(at) > 1e9 ? sec(at) : null;
    ST.layers = parseLayers(layers); ST.opts = opts; ST.asOf = !!opts.asOf && !!ST.at; ST.data = null;
    ST.explicitLayers = !(layers == null || layers === ''); ST.packInit = false;
    if (opts.years != null && YEARS.indexOf(Number(opts.years)) >= 0) ST.years = Number(opts.years);
    if (opts.type && !/^(CE|PE)$/i.test(opts.type)) opts.type = null;
    if (opts.type) opts.type = String(opts.type).toUpperCase();
    if (!ST.open) ST.lastFocus = document.activeElement;
    ST.open = true;
    $('uicScrim').hidden = false; $('uicDrawer').hidden = false;
    document.documentElement.classList.add('uic-open');
    /* T173: an option contract is titled as Dhan names it, "NIFTY 28 OCT 2026 CE 24850.00" (opts.expiry; none → "(expiry unknown)") */
    $('uicTitle').textContent = !opts.type ? symbol : window.agContract ? agContract.text({ sym: symbol, expiry: opts.expiry, type: opts.type, strike: opts.strike }) : symbol + ' ' + opts.strike + ' ' + opts.type; /* contract-ok: old fallback only when contract-name.js is not on the page */
    var side = $('uicSideBox');
    if (opts.sideHtml) { $('uicSide').innerHTML = opts.sideHtml; side.hidden = false; } else { side.hidden = true; $('uicSide').innerHTML = ''; }
    sync();
    $('uicClose').focus();
    return load();
  }
  function close() {
    if (!ST.open) return;
    ST.open = false; ST.seq++;
    destroy();
    $('uicScrim').hidden = true; $('uicDrawer').hidden = true;
    document.documentElement.classList.remove('uic-open');
    try { if (/^#chart=/.test(location.hash)) history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { agCatch('ui-chart.history', e, 'history.replaceState refused (sandboxed frame): no #chart= deep link, the drawer still works'); }
    if (ST.lastFocus && ST.lastFocus.focus && document.contains(ST.lastFocus)) ST.lastFocus.focus();
    if (typeof ST.opts.onClose === 'function') try { ST.opts.onClose(); } catch (e) { agCatch('ui-chart.onClose', e); /* page hook */ }
  }

  /* ── data ──────────────────────────────────────────────────────────────── */
  function optQuery() {
    var o = ST.opts;
    return o.type ? '&type=' + o.type + '&strike=' + encodeURIComponent(o.strike) + (o.expiry ? '&expiry=' + encodeURIComponent(o.expiry) : '') : '';
  }
  function fromCandles(j) {          // /api/chart/candles → model
    var vol = {}; (j.volume || []).forEach(function (v) { vol[sec(v.x)] = v.y; });
    var line = function (rows) { return (rows || []).filter(function (r) { return ok(r[1]); }).map(function (r) { return { time: sec(r[0]), value: r[1] }; }); };
    var bars = (j.candles || []).map(function (r) { return { time: sec(r[0]), open: r[1], high: r[2], low: r[3], close: r[4] }; });
    return { ok: true, bars: bars, vol: bars.map(function (b) { return ok(vol[b.time]) ? { time: b.time, value: vol[b.time] } : null; }).filter(Boolean),
      ema: { 9: line(j.ema9), 21: line(j.ema21), 50: line(j.ema50) }, kind: j.kind, lot: j.resolved ? j.resolved.lot : null,
      coverage: j.coverage || null, last: j.last, src: '/api/chart/candles tf=' + j.tf + ' (' + (j.source || 'chart route') + ')', note: j.note || null,
      generatedAt: j.generatedAt || null, cached: j.cached === true };
  }
  function fromAutochart(j) {        // /api/autochart?tf=D&candles=1 → model
    var S = (j.layers && j.layers.ema && j.layers.ema.series) || {};
    var line = function (rows) { return (rows || []).filter(function (r) { return ok(r[1]); }).map(function (r) { return { time: sec(r[0]), value: r[1] }; }); };
    return { ok: true, bars: (j.candles || []).map(function (r) { return { time: sec(r[0]), open: r[1], high: r[2], low: r[3], close: r[4] }; }), vol: [],
      ema: { 9: line(S['9']), 21: line(S['21']), 50: line(S['50']) }, kind: j.source && j.source.instrument, lot: null,
      coverage: j.source && j.source.coverage || null, src: '/api/autochart tf=D (' + ((j.source && j.source.detail) || 'scanner aggregate') + ')',
      note: 'Daily = one bar per 09:15–15:30 session, from 20 calendar days of 1-minute data' + (j.warm === false ? ' · EMA warm-up short (' + j.bars + ' of ' + j.warmBars + ' bars): a missing EMA is not drawn' : '') };
  }
  /* /api/chart/daily → model. EMA 9/21/50 from the closes (EMA(n) = c·k + prev·(1−k), k = 2/(n+1), seeded with the
     SMA of the first n closes; nothing is drawn before that — warm-up). Volume only where the file carries it (an index: none). */
  function emaOf(bars, n) {                 // SMA seed over the first n closes, then recursive — as the chart route does
    var k = 2 / (n + 1), e = 0, out = [];
    if (bars.length < n) return out;
    for (var i = 0; i < n; i++) e += bars[i].close;
    e /= n; out.push({ time: bars[n - 1].time, value: e });
    for (var j = n; j < bars.length; j++) { e = bars[j].close * k + e * (1 - k); out.push({ time: bars[j].time, value: e }); }
    return out;
  }
  /* T182: session VWAP of an OPTION CONTRACT's own premium candles — Σ(hlc3 × volume) / Σ volume, reset at each IST
     session (calendar day), causal (a bar only uses itself and earlier bars of the same day). A bar with no volume adds
     nothing; a session with no volume yet draws no point (never a flat line or a zero). → { rows:[{time,value}], n, noVol } */
  function vwapOf(bars, vol) {
    var vm = {}, out = [], day = null, pv = 0, vv = 0, nVol = 0;
    (vol || []).forEach(function (v) { if (v && ok(v.value) && v.value > 0) vm[v.time] = Number(v.value); });
    (bars || []).forEach(function (b) {
      var d = istDate(b.time);
      if (d !== day) { day = d; pv = 0; vv = 0; }
      var v = vm[b.time];
      if (v > 0 && ok(b.high) && ok(b.low) && ok(b.close)) { pv += (b.high + b.low + b.close) / 3 * v; vv += v; nVol++; }
      if (vv > 0) out.push({ time: b.time, value: pv / vv });
    });
    return { rows: out, n: nVol, noVol: nVol === 0 };
  }
  function fromDaily(j) {
    var bars = [], vol = [];
    (j.candles || []).forEach(function (r) {
      if (!ok(r[1]) || !ok(r[4])) return;
      var t = sec(r[0]); bars.push({ time: t, open: r[1], high: r[2], low: r[3], close: r[4] });
      if (ok(r[5]) && r[5] > 0) vol.push({ time: t, value: r[5] });
    });
    var src = j.sources ? Object.keys(j.sources).map(function (k) { return k + ' ' + j.sources[k]; }).join(', ') : '';
    var notes = [];
    if ((j.suspects || []).length) notes.push(j.suspects.length + ' possible split/bonus day(s) — NOT adjusted (stock prices are raw): ' + j.suspects.slice(0, 3).map(function (x) { return x.day + ' ' + (x.jumpPct > 0 ? '+' : '') + x.jumpPct + '%'; }).join(', '));
    if ((j.gaps || []).length) notes.push(j.gaps.length + ' missing session(s) — not interpolated');
    return { ok: true, bars: bars, vol: vol, ema: { 9: emaOf(bars, 9), 21: emaOf(bars, 21), 50: emaOf(bars, 50) }, kind: j.kind, lot: null, coverage: null,
      suspects: j.suspects || [], gaps: j.gaps || [], adjusted: j.adjusted, notes: notes, years: j.years,
      src: '/api/chart/daily years=' + esc(j.years) + ' (' + esc(j.firstDay || '—') + ' → ' + esc(j.lastDay || '—') + (src ? '; ' + esc(src) : '') + ')',
      note: 'Daily: one bar per session from end-of-day files; EMA computed in the browser from these closes' + (j.adjusted === false ? '; prices RAW — not adjusted for splits / bonuses' : '') };
  }
  /* ?fixture=1: bars + trendlines + fib + zones from /js/fixtures/autochart-pack.json (FIXTURE badge); anchors
     that are not confirmed swings of the fixture bars are dropped (agAutoPack.checkFixture) */
  function loadFixture() {
    return Promise.all([needPack(), getJ('/js/fixtures/autochart-pack.json')]).then(function (a) {
      var j = a[1];
      if (!j || !j.bars) return { ok: false, error: 'fixture /js/fixtures/autochart-pack.json: ' + ((j && j.error) || 'no bars') };
      var bars = j.bars.map(function (r) { return { time: sec(r[0]), open: r[1], high: r[2], low: r[3], close: r[4] }; });
      var chk = agAutoPack.checkFixture({ bars: bars, layers: j.layers }, tfSec(j.tf || '5'));
      return { ok: true, fixture: true, bars: bars, vol: [], ema: { 9: emaOf(bars, 9), 21: emaOf(bars, 21), 50: emaOf(bars, 50) }, kind: 'fixture', lot: null, coverage: null,
        auto: { ok: true, tf: j.tf || '5', source: { kind: 'FIXTURE' }, layers: { trendlines: chk.trendlines, fib: chk.fib } }, zones: chk.zones, dropped: chk.dropped,
        src: 'FIXTURE /js/fixtures/autochart-pack.json (synthetic bars — not ' + esc(ST.sym) + ')', note: j.note || '' };          // draw() escapes it
    });
  }
  function load() {
    var my = ++ST.seq, sym = ST.sym, tf = ST.tf, o = ST.opts, isOpt = !!o.type;
    say('loading ' + sym + ' ' + (tf === 'D' ? 'daily' : tf + 'm') + '…');
    $('uicInfo').textContent = 'loading…';
    var main = ST.fixture ? loadFixture() : tf === 'D' && !isOpt
      ? getJ('/api/chart/daily?symbol=' + encodeURIComponent(sym) + '&years=' + ST.years).then(function (j) { return j.ok ? fromDaily(j) : j; })
      : tf === 'D'
      ? getJ('/api/autochart?symbol=' + encodeURIComponent(sym) + '&tf=D&candles=1&sessions=60' + optQuery()).then(function (j) { return j.ok ? fromAutochart(j) : j; })
      : getJ('/api/chart/candles?symbol=' + encodeURIComponent(sym) + '&tf=' + tf + optQuery()).then(function (j) { return j.ok ? fromCandles(j) : j; });
    var intra = ['3', '5', '15'].indexOf(tf) >= 0 && !isOpt && !ST.fixture;
    /* T70: AFTER the candles, not beside them — /api/iv-oi-ema/chart reads /api/chart/candles itself, and two cold
       reads of one symbol at once made the inner one time out (500 "timeout": no crosses, no VWAP). Measured
       2026-10-12 09:45: TCS 3m candles 51 s cold, then iv-oi-ema/chart 0.26 s. */
    var ivo = intra ? main.then(function () { return getJ('/api/iv-oi-ema/chart/' + encodeURIComponent(sym) + '?tf=' + tf + (ST.at ? '&at=' + ST.at : '')); }) : Promise.resolve(null);
    /* the pack bar must not stop the chart: if its script fails the chart still draws, and the failure is counted */
    var pack = needPack().then(function () { buildPack(); initPack(); }, function (e) { agCatch('ui-chart.pack', e); });
    return Promise.all([needLW(), main, ivo, pack]).then(function (a) {
      if (my !== ST.seq) return false;
      var m = a[1], v = a[2];
      ST.data = { main: m, ivo: v, writing: null, prem: null };
      if (m.fixture) {
        ST.data.auto = m.auto; ST.data.autoKey = 'fixture';
        ST.data.writing = ST.data.prem = ST.data.ivo = { ok: false, why: 'fixture mode: live overlays are off', error: 'fixture mode: live overlays are off' };
      }
      var extra = [], queued = false;
      /* each optional layer redraws as soon as it lands — a slow premium lookup does not hold back the writing lines */
      var redraw = function () { if (my !== ST.seq || queued) return; queued = true; requestAnimationFrame(function () { queued = false; if (my === ST.seq) draw(); }); };
      if (m.ok && !m.fixture && ST.layers.indexOf('writing') >= 0) extra.push(loadWriting(my).then(redraw));
      if (m.ok && !m.fixture && ST.layers.indexOf('premium') >= 0) extra.push(loadPremium(my).then(redraw));
      if (m.ok && !m.fixture && autoOn()) extra.push(loadAuto(my).then(redraw));
      if (m.fixture) extra.push(needAuto().then(redraw));
      draw();
      return Promise.all(extra).then(function () { return true; });
    }).catch(function (e) { if (my === ST.seq) { say('chart failed: ' + e.message, true); $('uicInfo').textContent = e.message; } return false; });
  }
  function loadWriting(my) {
    var tf = ST.tf, D = ST.data;
    if (ST.opts.type) { D.writing = { ok: false, why: 'the writing overlays draw on the underlying, not on an option contract' }; return Promise.resolve(); }
    if (['3', '5', '15'].indexOf(tf) < 0) { D.writing = { ok: false, why: 'the writing overlays are built on 3m, 5m and 15m candles' }; return Promise.resolve(); }
    var bars = D.main.bars, day = bars.length ? istDate(bars[bars.length - 1].time) : null;
    if (ST.at) day = istDate(ST.at);
    return Promise.all([needWriting(), getJ('/api/writing-flow/chart?sym=' + encodeURIComponent(ST.sym) + '&tf=' + tf + (day ? '&day=' + day : ''))])
      .then(function (a) { if (my === ST.seq) D.writing = a[1]; })
      .catch(function (e) { if (my === ST.seq) D.writing = { ok: false, why: e.message }; });
  }
  /* Auto Chart Pack: one /api/autochart call for every auto layer that is on. In As-of mode the decision time
     is the focus candle's close, so only drawings that existed then come back (the API's replay rule). */
  function autoOn() { return ST.layers.some(function (x) { return AUTO.indexOf(x) >= 0; }); }
  function autoKey() { return ST.layers.filter(function (x) { return AUTO.indexOf(x) >= 0; }).sort().join(',') + '|' + (ST.asOf ? ST.at : ''); }
  function loadAuto(my) {
    var D = ST.data, tf = ST.tf;
    if (['3', '5', '15', 'D'].indexOf(tf) < 0) { D.auto = { ok: false, error: 'the auto chart layers are built on 3m, 5m, 15m and daily candles' }; return Promise.resolve(); }
    return needAuto().then(function () {
      var at = ST.asOf && ST.at ? (ST.at + tfSec(tf)) : null;
      return getJ('/api/autochart?symbol=' + encodeURIComponent(ST.sym) + '&tf=' + tf + '&layers=' + agAutoChart.apiLayers(ST.layers.filter(function (x) { return AUTO.indexOf(x) >= 0; })) + optQuery() + (at ? '&at=' + at : ''));
    }).then(function (j) { if (my === ST.seq) { D.auto = j; D.autoKey = autoKey(); } })
      .catch(function (e) { if (my === ST.seq) D.auto = { ok: false, error: e.message }; });
  }
  /* T56 High-Low zones: which /api/highlow/zones answer this chart needs — the day of the last bar shown and, intraday,
     that bar's close (HH:MM IST; the API floors it to 5 min and clamps it to now). As-of mode moves it with the cut. */
  function hlWant(bars) {
    if (ST.fixture || !bars.length) return null;
    if (ST.opts.type) return { na: 'High-Low zones are drawn on the underlying, not on an option contract' };
    var b = bars[bars.length - 1], day = istDate(b.time), at = ST.tf === 'D' ? null : istHM(b.time + tfSec(ST.tf));
    if (at && at > '15:30') at = '15:30';
    var key = ST.sym + '|' + day + '|' + (at || '');
    return { key: key, url: '/api/highlow/zones?symbol=' + encodeURIComponent(ST.sym) + '&day=' + day + (at ? '&at=' + encodeURIComponent(at) : '') };
  }
  /* fetched once per (symbol, day, at); the answer redraws the chart. getJ never rejects (4xx/5xx → { ok:false }) */
  function ensureHl(want) {
    var D = ST.data; if (!want || !D) return;
    if (want.na) { D.hl = { na: want.na }; D.hlKey = 'na'; return; }
    if (D.hlKey === want.key || D.hlLoading === want.key) return;
    D.hlLoading = want.key;
    var my = ST.seq;
    getJ(want.url).then(function (j) {
      if (my !== ST.seq || ST.data !== D || D.hlLoading !== want.key) return;
      D.hlLoading = null; D.hl = j; D.hlKey = want.key;
      draw();
    });
  }
  /* premium pane: the scanner's ATM CE / PE series when the symbol is on its board, else the ATM contract
     looked up from the broker's contract master (strike nearest the last close) */
  function loadPremium(my) {
    var D = ST.data, sym = ST.sym, tf = ST.tf;
    if (ST.opts.type) { D.prem = { ok: false, why: 'this chart IS the premium (an option contract)' }; return Promise.resolve(); }
    if (tf === 'D') { D.prem = { ok: false, why: 'no daily premium series — pick an intraday timeframe' }; return Promise.resolve(); }
    return getJ('/api/iv-oi-ema/option/' + encodeURIComponent(sym) + '?tf=' + tf).then(function (o) {
      if (my !== ST.seq) return;
      if (o && o.ok && o.series && ((o.series.CE && o.series.CE.bars && o.series.CE.bars.length) || (o.series.PE && o.series.PE.bars && o.series.PE.bars.length))) {
        var mk = function (S) { return S && S.bars ? { strike: S.strike, rows: S.bars.map(function (k) { return { time: sec(k.t), value: k.c }; }), lines: S.lines || null } : null; };
        D.prem = { ok: true, ce: mk(o.series.CE), pe: mk(o.series.PE), iv: (o.ivSeries || []).map(function (p) { return { time: sec(p.t), value: p.iv }; }), src: '/api/iv-oi-ema/option (scanner ATM legs)', bars: o.bars, barsWhy: o.barsWhy, expiry: o.expiry || null };   // T141: keep the payload's label
        return;
      }
      var last = D.main.bars.length ? D.main.bars[D.main.bars.length - 1].close : null;
      return getJ('/api/chart/universe?symbol=' + encodeURIComponent(sym)).then(function (u) {
        if (!u.ok || !u.expiries || !u.expiries.length) throw new Error('no listed expiries for ' + sym);
        var exp = u.expiries[0];
        return getJ('/api/chart/universe?symbol=' + encodeURIComponent(sym) + '&expiry=' + encodeURIComponent(exp)).then(function (x) {
          var ks = (x && x.strikes) || [];
          if (!ks.length || !ok(last)) throw new Error('no strike list or no last price to pick the ATM from');
          var k = ks.reduce(function (b, s) { return Math.abs(s - last) < Math.abs(b - last) ? s : b; }, ks[0]);
          var q = function (t) { return getJ('/api/chart/candles?symbol=' + encodeURIComponent(sym) + '&tf=' + tf + '&type=' + t + '&strike=' + k + '&expiry=' + encodeURIComponent(exp)); };
          return Promise.all([q('CE'), q('PE')]).then(function (r) {
            var mk = function (j) { return j && j.ok && j.candles && j.candles.length ? { strike: k, rows: j.candles.map(function (c) { return { time: sec(c[0]), value: c[4] }; }) } : null; };
            if (my !== ST.seq) return;
            var ce = mk(r[0]), pe = mk(r[1]);
            /* T70: SL / +40% / target lines only from the backend, and only on the contract they were computed for */
            var lw = fallbackLines(o, k, exp);
            if (ce) ce.lines = lw.CE; if (pe) pe.lines = lw.PE;
            D.prem = ce || pe ? { ok: true, ce: ce, pe: pe, iv: [], src: '/api/chart/candles ATM ' + k + ' · ' + exp, linesWhy: lw.why, expiry: exp } : { ok: false, why: 'no candles for the ATM ' + k + ' contracts' };
          });
        });
      });
    }).catch(function (e) { if (my === ST.seq) D.prem = { ok: false, why: e.message }; });
  }

  /* ── T70 rules (pure; tested in node by test/ui-ivoiema-chart.test.js) ───── */
  /** the backend's SL / book / target for one leg → price lines. Nothing is computed here except the "+N%"
      label, read off the backend's own book ÷ entryRef; a missing value draws no line. */
  function premLines(lines) {
    if (!lines) return [];
    var out = [];
    if (ok(lines.sl)) out.push({ k: 'sl', t: 'SL', p: Number(lines.sl) });
    if (ok(lines.book)) out.push({ k: 'book', t: ok(lines.entryRef) && Number(lines.entryRef) > 0 ? '+' + Math.round((lines.book / lines.entryRef - 1) * 100) + '%' : '+book', p: Number(lines.book) });
    if (ok(lines.target)) out.push({ k: 'target', t: 'target', p: Number(lines.target) });
    return out;
  }
  /** fallback premium (contract-master ATM): the backend's lines apply only when its strike + expiry are the same contract */
  function fallbackLines(o, k, exp) {
    var r = { CE: null, PE: null, why: null }, S = o && o.ok && o.series ? o.series : null;
    if (!S || !((S.CE && S.CE.lines) || (S.PE && S.PE.lines))) { r.why = 'the backend sent no SL / target lines for this symbol — none drawn'; return r; }
    var bad = [];
    ['CE', 'PE'].forEach(function (t) {
      var L = S[t]; if (!L || !L.lines) return;
      if (Number(L.strike) === Number(k) && (!o.expiry || !exp || String(o.expiry) === String(exp))) r[t] = L.lines;
      else bad.push(t + ' ' + L.strike + (o.expiry ? ' ' + o.expiry : ''));
    });
    if (bad.length) r.why = 'the backend\'s SL / target lines are for ' + bad.join(', ') + ', not ATM ' + k + ' ' + exp + ' — not drawn';
    return r;
  }
  /** data age of an intraday chart. lastOpen = open (s) of the newest bar the API sent; /api/chart/candles sends
      the forming bar (measured 09:52 → newest bar 09:50), so the next bar is overdue once lastOpen + tf has passed.
      STALE = overdue by more than staleMin minutes while the market is open. */
  function ageOf(lastOpen, tfS, nowS, staleMin, marketOpen) {
    if (!ok(lastOpen) || !ok(tfS) || !ok(nowS)) return null;
    var lim = (ok(staleMin) && staleMin > 0 ? Number(staleMin) : 5) * 60, behind = nowS - (lastOpen + tfS);
    return { lastOpen: lastOpen, forming: behind < 0, behindSec: Math.max(0, Math.round(behind)), limitMin: lim / 60, stale: !!marketOpen && behind > lim };
  }
  /** the newest bar's open when it is still forming (no marker may sit on it — no look-ahead), else null */
  function formingAt(bars, tfS, nowS) {
    var b = bars && bars.length ? bars[bars.length - 1] : null;
    return b && b.time + tfS > nowS ? b.time : null;
  }
  /** info-box text for the focus candle from /api/iv-oi-ema/chart's focus (backend values only, escaped) */
  function focusText(F, ema) {
    if (!F) return '';
    var e = ema || {}, s = ok(F.sincePct) ? (F.sincePct > 0 ? '+' : '') + Number(F.sincePct).toFixed(2) + '%' : '—';
    return '<b>' + esc(F.label || '') + '</b> · EMA ' + esc(e.fast || 9) + ' ' + f2(F.emaFast) + ' · EMA ' + esc(e.slow || 21) + ' ' + f2(F.emaSlow)
      + ' · bars since ' + (ok(F.barsSince) ? Number(F.barsSince) : '—') + ' · since ' + s;
  }
  function marketOpenNow() {
    try { return !!(window.UIKit && UIKit.market && /^open/.test(UIKit.market().c)); }
    catch (e) { agCatch('ui-chart.market', e); return false; }
  }

  /* ── draw ──────────────────────────────────────────────────────────────── */
  function destroy() {
    try { if (CH.main) CH.main.remove(); } catch (e) { agCatch('ui-chart.remove', e, 'chart already removed (the library throws on a second remove); the reference is dropped next'); }
    try { if (CH.prem) CH.prem.remove(); } catch (e) { agCatch('ui-chart.remove', e, 'chart already removed (the library throws on a second remove); the reference is dropped next'); }
    CH.main = CH.prem = null; CH.s = {};
  }
  function say(t, warn) {
    var m = $('uicMsg'); if (!m) return;
    if (!t) { m.hidden = true; return; }
    m.hidden = false; m.textContent = t; m.classList.toggle('warn', !!warn);
  }
  function has(id) { return ST.layers.indexOf(id) >= 0; }
  function chartOpts(P, daily) {
    return { autoSize: true, layout: { background: { color: 'transparent' }, textColor: P.text, fontSize: 11 },
      grid: { vertLines: { color: P.grid }, horzLines: { color: P.grid } },
      rightPriceScale: { borderColor: P.border, minimumWidth: 64 }, crosshair: { mode: 0 },
      localization: { timeFormatter: function (t) { return daily ? istDate(t) : istDT(t); } },
      timeScale: { borderColor: P.border, timeVisible: !daily, secondsVisible: false,
        tickMarkFormatter: function (t, type) { return daily || type < 3 ? istDate(t).slice(5) : istHM(t); } } };
  }
  /** the last bar whose open is at or before `t` (seconds) — the candle that contains it */
  function barAt(bars, t) {
    var idx = -1;
    for (var i = 0; i < bars.length; i++) { if (bars[i].time <= t) idx = i; else break; }
    return idx;
  }
  function draw() {
    destroy();
    var D = ST.data; if (!D) return;
    var m = D.main, P = palette(), daily = ST.tf === 'D', LW = window.LightweightCharts, info = [], foot = [];
    $('uicKind').innerHTML = '';
    if (!m || !m.ok) {
      say((m && (m.note || m.error)) || 'no chart', true);
      $('uicInfo').textContent = (m && m.error) || 'no data';
      $('uicFoot').innerHTML = footer([]);
      window.__uicFocus = { symbol: ST.sym, tf: ST.tf, at: ST.at, idx: -1, barTime: null, exact: false, error: (m && m.error) || 'no data' };
      if (window.agAutoPack) syncPack(agAutoPack.availability({ fixture: false, api: true, hl: { state: 'unavailable', label: 'unavailable', why: 'no chart for this symbol — High-Low zones not asked' } }));
      if ($('uicHlBadge')) $('uicHlBadge').hidden = true;
      return;
    }
    var all = m.bars;
    if (!all.length) { say(m.note || 'no candles in this window (holiday, or the contract had not started trading)', true); $('uicInfo').textContent = '0 bars'; $('uicFoot').innerHTML = footer([m.src]); return; }
    say('');
    /* focus candle (asOf) */
    var fIdx = ST.at ? barAt(all, ST.at) : -1, fBar = fIdx >= 0 ? all[fIdx] : null;
    var exact = !!(fBar && ST.at - fBar.time < tfSec(ST.tf));
    window.__uicFocus = { symbol: ST.sym, tf: ST.tf, at: ST.at, idx: fIdx, barTime: fBar ? fBar.time : null, exact: exact, bars: all.length };
    var cut = ST.asOf && fBar ? fBar.time : Infinity;
    var upto = function (arr) { return cut === Infinity ? arr : arr.filter(function (p) { return p.time <= cut; }); };
    var bars = upto(all);
    ensureHl(hlWant(bars));

    var el = $('uicMain');
    CH.main = LW.createChart(el, chartOpts(P, daily));
    var c = CH.s.c = CH.main.addCandlestickSeries({ upColor: P.up, downColor: P.down, borderVisible: false, wickUpColor: P.up, wickDownColor: P.down });
    c.setData(bars);
    var line = function (data, color, w, style) {
      var s = CH.main.addLineSeries({ color: color, lineWidth: w || 1, lineStyle: style || 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      s.setData(upto(data)); return s;
    };
    var emaMiss = [], PK = window.agAutoPack, ribbonOn = !!(PK && ST.pack.ribbon);
    var packDrawn = { ribbon: 0, trendlines: 0, fib: 0, zones: 0, hlzones: 0 };
    /* EMA ribbon 9/21/50/200: computed from ALL bars (causal), then cut at the As-of candle like every line */
    if (ribbonOn) {
      var rb = PK.ribbon(all);
      [[9, P.e9, 2], [21, P.e21, 2], [50, P.e50, 1], [200, P.e200, 1]].forEach(function (e) {
        if (rb.series[e[0]].length) { CH.s['ema' + e[0]] = line(rb.series[e[0]], e[1], e[2]); packDrawn.ribbon++; }
      });
      if (rb.missing.length) info.push('EMA ribbon: ' + rb.missing.join(', ') + ' need more bars than the ' + all.length + ' on this chart — not drawn');
      foot.push('EMA ribbon: computed in the browser from these ' + all.length + ' bars (SMA seed)');
    }
    [['ema9', 9, P.e9], ['ema21', 21, P.e21], ['ema50', 50, P.e50]].forEach(function (e) {
      if (!has(e[0]) || ribbonOn) return;                       // the ribbon already draws 9/21/50
      if (m.ema[e[1]] && m.ema[e[1]].length) CH.s[e[0]] = line(m.ema[e[1]], e[2], e[1] === 50 ? 1 : 2); else emaMiss.push('EMA ' + e[1]);
    });
    if (emaMiss.length) info.push(emaMiss.join(', ') + ': not enough bars yet — not drawn');
    /* VWAP ± bands: the scanner's own session VWAP (hlc3, volume weighted) */
    if (has('vwap')) {
      var v = D.ivo;
      if (ST.opts.type && !daily) {
        /* T182: an option contract — VWAP of its own premium, computed here from the candles + volume on screen */
        var ow = vwapOf(all, m.vol);
        if (ow.noVol) info.push('VWAP: this contract\'s candles carry no volume — not drawn');
        else { CH.s.vwap = line(ow.rows, P.vwap, 2); foot.push('VWAP (premium): session VWAP of this contract, computed in the browser from these ' + all.length + ' bars (hlc3 × volume, resets each IST day)'); }
      }
      else if (daily || ST.tf === '1') info.push('VWAP: drawn on 3m / 5m / 15m only');
      else if (!v || !v.ok) info.push('VWAP: unavailable — ' + esc((v && (v.error || v.note)) || 'no answer'));
      else if (v.kind === 'index') info.push('VWAP: ' + esc(v.vwapNote || 'an index has no volume, so it has no VWAP'));
      else {
        var pick = function (k) { return v.candles.filter(function (x) { return ok(x[k]); }).map(function (x) { return { time: sec(x.t), value: x[k] }; }); };
        CH.s.vwap = line(pick('vwap'), P.vwap, 1); line(pick('vwapUp'), P.vwap, 1, 2); line(pick('vwapDn'), P.vwap, 1, 2);
        foot.push(v.vwapNote);
      }
    }
    if (has('vol')) {
      if (m.vol.length && m.vol.some(function (x) { return x.value > 0; })) {
        var byT = {}; all.forEach(function (b) { byT[b.time] = b; });
        var hv = CH.main.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', priceLineVisible: false, lastValueVisible: false });
        CH.main.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        hv.setData(upto(m.vol).map(function (x) { var b = byT[x.time]; return { time: x.time, value: x.value, color: alpha(b && b.close >= b.open ? P.up : P.down, 0.35) }; }));
      } else info.push(daily ? 'Volume: the daily series carries none' : 'Volume: none on this instrument (an index has no volume)');
    }
    /* markers: page markers + the scanner's stored crosses + writing events + the focus candle */
    var marks = [], dropped = 0, droppedForming = 0, nowS = Math.floor(Date.now() / 1000);
    /* T70 no look-ahead: an event marker never sits on the bar that is still forming */
    var formT = daily ? null : formingAt(bars, tfSec(ST.tf), nowS);
    var snap = function (t) { var s = sec(t), i = barAt(bars, s); if (i < 0 || s - bars[i].time >= tfSec(ST.tf) * (daily ? 1 : 1)) return null; return bars[i].time; };
    var addMark = function (t, kind, text, dir, color) {
      var at = snap(t); if (at === null) { dropped++; return; }
      if (formT !== null && at === formT) { droppedForming++; return; }
      var up = dir === 'up' || dir === 'BULL' || dir === 'bull', dn = dir === 'down' || dir === 'BEAR' || dir === 'bear';
      marks.push({ time: at, position: up ? 'belowBar' : 'aboveBar', color: color || (up ? P.up : dn ? P.down : (P[MK[kind]] || P.info)),
        shape: up ? 'arrowUp' : dn ? 'arrowDown' : 'circle', text: text || kind, kind: kind });
    };
    if (has('markers')) {
      (ST.opts.markers || []).forEach(function (x) { if (x && ok(x.t)) addMark(x.t, x.kind || 'mark', x.text, x.dir, x.color); });
      if (D.ivo && D.ivo.ok) (D.ivo.crosses || []).forEach(function (x) { addMark(x.t, 'cross', x.label, x.dir); });
    }
    var W = D.writing;
    if (has('writing')) {
      if (W && W.ok && window.agWriting) {
        agWriting.mergeMarkers(agWriting.eventMarkers(W.candles, W.config && W.config.marker_min_strength), agWriting.wallShiftMarkers(W.walls && W.walls.shifts))
          .forEach(function (x) { addMark(x.time, 'writing', x.text, null, x.color); });
        agWriting.zoneLines(W.zones).forEach(function (z) { c.createPriceLine(z); });
        foot.push('Writing: ' + esc(W.label || agWriting.LABEL) + (W.src ? ' · ' + esc(W.src) : '') + barsChip(W));   // T141
        var wDay = W.nonTradingDay ? (W.nonTradingDay.shown || W.day) : (W.day && W.day !== istDate(Math.floor(Date.now() / 1000)) && window.UIKit && /closed/.test(UIKit.market().c) ? W.day : null);
        if (wDay) info.unshift('<span class="uic-warn">Writing: Market closed — showing ' + esc(wDay) + '</span>');
      } else info.push('Writing: ' + esc((W && (W.why || W.error)) || 'loading…'));
    }
    /* Auto Chart Pack drawings (INFO ONLY) */
    if (autoOn()) {
      var A = D.auto;
      if (A && window.agAutoChart) {
        /* no look-ahead: a trendline / fib confirmed after the last bar on screen is not drawn */
        if (A.ok && A.layers && PK) {
          var cutMs = (bars[bars.length - 1].time + tfSec(ST.tf)) * 1000, A2 = {}, L2 = {}, late = 0;
          Object.keys(A).forEach(function (k) { A2[k] = A[k]; });
          Object.keys(A.layers).forEach(function (k) {
            if (k !== 'trendlines' && k !== 'fib') { L2[k] = A.layers[k]; return; }
            var na = PK.notAfter(A.layers[k], cutMs); L2[k] = na.keep; late += na.dropped;
          });
          A2.layers = L2; A = A2;
          if (late) info.push(late + ' trendline/fib drawing(s) confirmed after the last bar shown — not drawn (no look-ahead)');
          packDrawn.trendlines = has('trendlines') ? (L2.trendlines || []).length : 0;
          packDrawn.fib = has('fib') ? (L2.fib || []).filter(function (f) { return f.status === 'ACTIVE'; }).length : 0;
        }
        var g = agAutoChart.build(A, bars.map(function (b) { return b.time; }), ST.layers, { up: P.up, down: P.down, info: P.info, amber: P.amber, violet: P.violet, cyan: P.cyan });
        g.markers.forEach(function (x) {
          var n0 = marks.length; addMark(x.time, x.kind, x.text, null, x.color);
          if (marks.length > n0) { marks[marks.length - 1].position = x.position; marks[marks.length - 1].shape = x.shape; }
        });
        g.priceLines.forEach(function (pl) { c.createPriceLine(pl); });
        g.lines.forEach(function (ln) { var s = CH.main.addLineSeries({ color: ln.color, lineWidth: ln.width, lineStyle: ln.style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }); s.setData(ln.data); });
        g.notes.forEach(function (n) { info.push(esc(n)); });
        if (A.ok) foot.push('Auto chart: /api/autochart tf=' + esc(A.tf) + ' · ' + esc((A.source && A.source.kind) || '') + (A.at && ST.asOf ? ' · as of ' + esc(istDT(sec(A.at))) : '') + ' · INFO ONLY');
      } else info.push('Auto chart: loading…');
    }
    /* Auto Chart Pack: zones (fixture only until S1 has an API), switch states, legend */
    var avail = null;
    if (PK) {
      var apiDown = !!(D.auto && D.auto.ok === false && /404|not found|could not reach/i.test(D.auto.error || ''));
      var hlS = PK.hlState(D.hl);
      avail = PK.availability({ fixture: !!m.fixture, api: apiDown ? false : true, hl: hlS });
      /* T56 High-Low zones: drawn exactly as /api/highlow/zones sent them; a zone confirmed after the close of the
         last bar shown is not drawn (no look-ahead); the INFO ONLY badge carries the payload's own verdict */
      var hb = $('uicHlBadge');
      if (ST.pack.hlzones && avail.hlzones.enabled) {
        var H = D.hl, hd = PK.hlDrawable(H, (bars[bars.length - 1].time + tfSec(ST.tf)) * 1000);
        /* each edge starts at the first bar opening at/after its confirmedAt — never painted over earlier candles */
        var hs = PK.hlSegments(PK.hlLines(hd.zones, P.violet), bars.map(function (b) { return b.time; }));
        hs.segs.forEach(function (sg) {
          var L = sg.line, s = CH.main.addLineSeries({ color: L.color, lineWidth: L.lineWidth, lineStyle: L.lineStyle, priceLineVisible: false,
            lastValueVisible: !!L.label, title: L.label ? L.title.replace(/ top · INFO ONLY$| · INFO ONLY$/, '') : '', crosshairMarkerVisible: false });
          s.setData(sg.data);
        });
        if (hs.notOnBar) info.push(hs.notOnBar + ' High-Low zone(s) confirmed inside the last bar — drawn once a bar opens after it');
        packDrawn.hlzones = hd.zones.length - hs.notOnBar;
        if (hd.dropped) info.push(hd.dropped + ' High-Low zone(s) confirmed after the last bar shown — not drawn (no look-ahead)');
        if (!hd.zones.length) info.push('High-Low zones: none confirmed by the last bar shown');
        /* T146: the day the daily levels come from + why each missing level is missing, as the payload sends them */
        var lvT = PK.hlLevelsText ? PK.hlLevelsText(H) : '';
        foot.push('High-Low zones: /api/highlow/zones ' + esc(H.symbol) + ' ' + esc(H.day) + ' as of ' + esc(H.asOfIst || '—') + ' IST · ' + hd.zones.length + ' drawn'
          + (lvT ? ' · ' + esc(lvT) : '') + ' · INFO ONLY, never a side');
        if (hb) { hb.hidden = false; hb.textContent = PK.hlVerdict(H); hb.title = PK.hlBadgeTitle(H); }
      } else if (hb) hb.hidden = true;
      if (ST.pack.zones && avail.zones.enabled && m.zones) {
        var zk = PK.notAfter(m.zones, (bars[bars.length - 1].time + tfSec(ST.tf)) * 1000);
        PK.zoneLines(zk.keep, P, 'FIXTURE · INFO ONLY').forEach(function (pl) { c.createPriceLine(pl); });
        packDrawn.zones = zk.keep.length;
        if (zk.dropped) info.push(zk.dropped + ' zone(s) confirmed after the last bar shown — not drawn');
      }
      if (m.fixture && m.dropped && m.dropped.length) info.push('fixture: ' + m.dropped.length + ' drawing(s) not on a confirmed swing — dropped');
      syncPack(avail);
      var on = {}; PK.IDS.forEach(function (id) { on[id] = !!(avail[id].enabled && ST.pack[id]); });
      $('uicPackLegend').innerHTML = PK.legendHtml(on, { e9: P.e9, e21: P.e21, e50: P.e50, e200: P.e200, up: P.up, down: P.down, amber: P.amber, muted: P.text, hl: P.violet });
    }
    window.__uicPack = { fixture: !!m.fixture, pack: JSON.parse(JSON.stringify(ST.pack)), avail: avail, drawn: packDrawn, hl: PK ? PK.hlState(D.hl) : null };
    if (daily && m.suspects && m.suspects.length) m.suspects.forEach(function (x) {
      addMark(Date.parse(x.day + 'T09:15:00+05:30') / 1000, 'split', 'split/bonus? not adjusted', null, P.amber);
    });
    if (daily && m.notes) m.notes.forEach(function (n) { info.push('<span class="uic-warn">' + esc(n) + '</span>'); });
    /* the focus candle's marker — unless it is a stored cross already marked ▲ / ▼ with its label (T70) */
    var crossShown = fBar && has('markers') && D.ivo && D.ivo.ok && (D.ivo.crosses || []).some(function (x) { return snap(x.t) === fBar.time; });
    if (fBar && !crossShown) marks.push({ time: fBar.time, position: 'aboveBar', color: P.focus, shape: 'arrowDown', text: exact ? 'here' : 'here (nearest earlier bar)', kind: 'focus' });
    marks.sort(function (a, b) { return a.time - b.time; });
    c.setMarkers(marks);
    if (dropped) info.push(dropped + ' marker(s) outside these candles — not drawn');
    if (droppedForming) info.push(droppedForming + ' marker(s) on the forming candle — drawn once it closes (no look-ahead)');
    /* T70: the scanner's own focus (cross label, EMA values, bars since, % since) when it is this candle */
    var vf = D.ivo && D.ivo.ok && D.ivo.focus && fBar && sec(D.ivo.focus.t) === fBar.time ? D.ivo.focus : null;
    if (fBar) c.createPriceLine({ price: vf && ok(vf.price) ? vf.price : fBar.close, color: P.focus, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: vf && vf.cross ? 'EMA ' + ((D.ivo.ema && D.ivo.ema.fast) || 9) + '×' + ((D.ivo.ema && D.ivo.ema.slow) || 21) : 'focus' });
    /* OI walls: the scanner's top-3 per side from the chain; else the writing board's CE / PE wall */
    if (has('walls')) {
      var ow = D.ivo && D.ivo.ok ? D.ivo.oiWalls : null, drawn = 0;
      if (ow && ((ow.ce || []).length || (ow.pe || []).length)) {
        (ow.ce || []).forEach(function (w, i) { if (ok(w.k)) { drawn++; c.createPriceLine({ price: w.k, color: P.down, lineWidth: i ? 1 : 2, lineStyle: i ? 1 : 0, axisLabelVisible: i === 0, title: 'CE wall ' + w.k }); } });
        (ow.pe || []).forEach(function (w, i) { if (ok(w.k)) { drawn++; c.createPriceLine({ price: w.k, color: P.up, lineWidth: i ? 1 : 2, lineStyle: i ? 1 : 0, axisLabelVisible: i === 0, title: 'PE wall ' + w.k }); } });
        foot.push('OI walls: chain ' + esc(ow.src || '') + (ow.at ? ' at ' + esc(istHM(sec(Date.parse(ow.at)))) + ' IST' : ''));
      } else if (W && W.ok && window.agWriting && W.walls) {
        agWriting.wallLines(W.walls).forEach(function (x) { drawn++; c.createPriceLine(x); });
        if (drawn) foot.push('OI walls: from the writing board (estimated from OI + premium)');
      }
      if (!drawn) info.push(ST.opts.type ? 'OI walls: drawn on the underlying' : daily || ST.tf === '1' ? 'OI walls: on 3m / 5m / 15m' : 'OI walls: no chain recorded for ' + ST.sym + ' today');
    }
    /* view: the focus candle in the middle-right, else everything */
    var bi = fBar ? bars.indexOf(fBar) : -1;
    if (bi >= 0) CH.main.timeScale().setVisibleLogicalRange({ from: bi - (daily ? 20 : 60), to: bi + (daily ? 4 : 20) });
    else CH.main.timeScale().fitContent();
    /* legend on hover */
    CH.main.subscribeCrosshairMove(function (p) {
      var L = $('uicLegend'); if (!L) return;
      var k = p && p.seriesData && p.seriesData.get(c);
      if (!k) { L.innerHTML = legendFor(bars[bars.length - 1], null); return; }
      L.innerHTML = legendFor(k, p);
    });
    $('uicLegend').innerHTML = legendFor(bars[bars.length - 1], null);
    drawPremium(P, info, foot);

    /* kind + trust badges */
    var B = window.UIKit && UIKit.badge ? UIKit.badge : function (k, t) { return '<span class="uik-badge">' + esc(t || k) + '</span>'; };
    var kb = [];
    kb.push('<span class="uic-k">' + esc(ST.opts.type ? 'OPTION' : (m.kind || (D.ivo && D.ivo.kind) || '').toUpperCase() || '—') + '</span>');
    if (m.coverage && m.coverage.complete === false) kb.push(B('estimated', 'LAST 15 MIN MISSING', 'This feed\'s intraday for a stock stops at ' + (m.coverage.coversTo || '15:15') + ' — a whole-day high, low or close must not be read off this chart.'));
    if (m.fixture) kb.push('<span class="tag warn fixbadge uic-fix" title="Sample data from /js/fixtures/autochart-pack.json (?fixture=1) — synthetic bars, not live data">FIXTURE</span>');
    /* T70 data age: STALE (grey) when the next bar is overdue by more than staleMin minutes while the market is open */
    var age = daily ? null : ageOf(all[all.length - 1].time, tfSec(ST.tf), nowS, ST.opts.staleMin, marketOpenNow());
    $('uicCharts').classList.toggle('uic-stale', !!(age && age.stale));
    window.__uicAge = age;
    if (age && age.stale) kb.push(B('stale', 'STALE', 'Newest bar ' + istHM(age.lastOpen) + ' IST — the next bar is ' + Math.round(age.behindSec / 60) + ' min overdue (limit ' + age.limitMin + ' min). Do not read the latest price off this chart.'));
    kb.push(B('info_only')); kb.push(B('paper'));
    $('uicKind').innerHTML = kb.join('');
    if (age) foot.unshift('Data age: newest bar ' + istHM(age.lastOpen) + ' IST' + (age.forming ? ' (forming)' : ' · ' + Math.round(age.behindSec / 60) + ' min since it closed') + (m.generatedAt ? ' · fetched ' + esc(istHM(sec(Date.parse(m.generatedAt)))) + ' IST' + (m.cached ? ' (cached)' : '') : ''));
    /* info line */
    var head = fBar
      ? '<b>' + (exact ? 'Candle ' : 'Nearest earlier candle ') + esc(daily ? istDate(fBar.time) : istHM(fBar.time) + '–' + istHM(fBar.time + tfSec(ST.tf))) + ' IST</b> · close ₹' + f2(fBar.close) + (vf ? ' · ' + focusText(vf, D.ivo.ema) : '') + (ST.asOf ? ' · <b>as of</b> (later candles hidden)' : '')
      : (ST.at ? '<span class="uic-warn">No candle at or before ' + esc(istDT(ST.at)) + ' in this window</span>' : '<b>' + bars.length + ' bars</b> · last ₹' + f2(bars[bars.length - 1].close));
    if (age && age.stale) head = '<span class="uic-warn">STALE — next bar ' + Math.round(age.behindSec / 60) + ' min overdue</span> · ' + head;
    $('uicInfo').innerHTML = head + (info.length ? ' · <span class="uic-dim">' + info.join(' · ') + '</span>' : '');
    foot.unshift(m.src); if (m.note) foot.push(esc(m.note));
    if (D.ivo && D.ivo.ok && D.ivo.source) foot.push(esc(D.ivo.source));
    $('uicFoot').innerHTML = footer(foot);
  }
  function legendFor(k, p) {
    if (!k) return '';
    var s = '<span><i>O</i>' + f2(k.open) + '</span><span><i>H</i>' + f2(k.high) + '</span><span><i>L</i>' + f2(k.low) + '</span><span><i>C</i>' + f2(k.close) + '</span>';
    if (p && p.seriesData) {
      [['ema9', 'EMA9'], ['ema21', 'EMA21'], ['ema50', 'EMA50'], ['ema200', 'EMA200'], ['vwap', 'VWAP']].forEach(function (x) {
        var sr = CH.s[x[0]], d = sr && p.seriesData.get(sr);
        if (d && ok(d.value)) s += '<span><i>' + x[1] + '</i>' + f2(d.value) + '</span>';
      });
      if (p.time) s = '<span class="uic-dim">' + esc(ST.tf === 'D' ? istDate(p.time) : istDT(p.time)) + '</span>' + s;
    }
    return s;
  }
  function drawPremium(P, info, foot) {
    var box = $('uicPrem'), D = ST.data, R = D.prem;
    var on = has('premium') && R && R.ok;
    box.hidden = !on;
    $('uicCharts').classList.toggle('with-prem', !!on);
    if (has('premium') && !on) info.push('Premium: ' + esc((R && R.why) || 'loading…'));
    if (!on) return;
    var LW = window.LightweightCharts;
    CH.prem = LW.createChart(box, Object.assign(chartOpts(P, false), { leftPriceScale: { visible: !!(R.iv && R.iv.length), borderColor: P.border } }));
    var leg = [], nLines = 0, LC = { sl: P.down, book: P.amber, target: P.up };
    var add = function (S, color, cp) {
      if (!S || !S.rows.length) return;
      /* T173: the leg is named as Dhan names it (expiry from the payload: o.expiry or the contract-master expiry); ATM is a tag */
      var cobj = { sym: ST.sym, expiry: R.expiry, type: cp, strike: S.strike };
      var name = window.agContract ? agContract.text(cobj) : 'ATM ' + cp + ' ' + S.strike;
      /* T70: SL / +40% / target exactly as the backend sent them (premLines draws nothing it was not given);
         the scale stretches to keep them on screen (a target 1.6× the premium was drawn off-scale before) */
      var PL = premLines(S.lines);
      var s = CH.prem.addLineSeries({ color: color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: name,
        autoscaleInfoProvider: function (orig) {
          var r = orig(); if (!r || !r.priceRange || !PL.length) return r;
          PL.forEach(function (l) { r.priceRange.minValue = Math.min(r.priceRange.minValue, l.p); r.priceRange.maxValue = Math.max(r.priceRange.maxValue, l.p); });
          return r;
        } });
      s.setData(S.rows);
      PL.forEach(function (l) { nLines++; s.createPriceLine({ price: l.p, color: LC[l.k], lineStyle: 2, lineWidth: 1, axisLabelVisible: false, title: name + ' ' + l.t }); });
      leg.push('<span style="color:' + color + '">▬</span> ' + (window.agContract ? agContract.html(cobj, { tag: 'ATM' }) : esc(name)));
    };
    add(R.ce, P.blue, 'CE'); add(R.pe, P.orange, 'PE');
    if (!nLines) info.push('Premium SL / +40% / target: ' + esc(R.linesWhy || 'the backend sent no lines (no entry reference yet) — none drawn'));
    if (!(R.iv && R.iv.length)) info.push('ATM IV line: ' + (R.src && /scanner/.test(R.src) ? 'no IV recorded for these legs yet' : 'only from the scanner\'s ATM legs') + ' — not drawn');
    if (R.iv && R.iv.length) {
      var seen = {}, iv = CH.prem.addLineSeries({ color: P.violet, lineWidth: 1, priceScaleId: 'left', priceLineVisible: false, title: 'ATM IV' });
      iv.setData(R.iv.filter(function (p) { if (seen[p.time] || !ok(p.value)) return false; seen[p.time] = 1; return true; }));
      leg.push('<span style="color:' + P.violet + '">▬ ATM IV (left)</span>');
    }
    $('uicPremLegend').innerHTML = leg.join(' ') + ' <span class="uic-dim">premium · ' + esc(R.src) + '</span>';
    try {
      CH.main.timeScale().subscribeVisibleTimeRangeChange(function (r) { if (r && CH.prem) try { CH.prem.timeScale().setVisibleRange(r); } catch (e2) { agCatch('ui-chart.range', e2, 'visible range has no premium bars: this one scroll leaves the panes unsynced'); } });
      var r0 = CH.main.timeScale().getVisibleRange(); if (r0) CH.prem.timeScale().setVisibleRange(r0);
    } catch (e) { agCatch('ui-chart.sync', e); }
    foot.push('Premium: ' + esc(R.src) + barsChip(R));   // T141: only the iv-oi-ema/option payload carries a label
  }
  function footer(parts) {
    return parts.filter(Boolean).map(function (p) { return '<span>' + p + '</span>'; }).join(' · ')
      + ' · <span>"—" = no data, never 0 · Paper / research, not advice · Lightweight Charts™ v4.2.3 (Apache-2.0)</span>';
  }

  /* ── links the boards carry → open() arguments ─────────────────────────── */
  function fromLink(u) {
    try {
      var url = new URL(u, location.origin), p = url.searchParams;
      var sym = p.get('symbol') || p.get('inst') || p.get('q') || p.get('sym');
      if (!sym && /^\/iv-oi-ema\.html/.test(url.pathname)) return null;
      var o = {};
      if (p.get('type') && p.get('strike')) { o.type = p.get('type'); o.strike = p.get('strike'); o.expiry = p.get('expiry') || null; }
      var layers = p.get('layers') || (/(^|,)writing(,|$)/.test(p.get('overlays') || '') ? DEFAULT_LAYERS.concat('writing').join(',') : null);
      return sym ? { symbol: sym.toUpperCase(), tf: p.get('tf') || '5', at: p.get('at') ? Number(p.get('at')) : null, layers: layers, opts: o } : null;
    } catch (e) { return null; }
  }
  /* #chart=SYM&tf=5&at=…&layers=…  → open() arguments */
  function fromHash(h) {
    h = String(h || '');
    if (!/^#chart=/.test(h)) return null;
    var p = new URLSearchParams(h.slice(1).replace(/^chart=/, 'symbol='));
    var o = { asOf: p.get('asof') === '1' };
    if (p.get('type') && p.get('strike')) { o.type = p.get('type'); o.strike = p.get('strike'); o.expiry = p.get('expiry') || null; }
    if (p.get('years')) o.years = Number(p.get('years'));
    return p.get('symbol') ? { symbol: p.get('symbol'), tf: p.get('tf') || '5', at: p.get('at') ? Number(p.get('at')) : null, layers: p.get('layers'), opts: o } : null;
  }

  window.UIChart = { open: open, close: close, fromLink: fromLink, fromHash: fromHash, LAYERS: LAYERS, DEFAULT_LAYERS: DEFAULT_LAYERS,
    state: function () { return { symbol: ST.sym, tf: ST.tf, at: ST.at, layers: ST.layers.slice(), asOf: ST.asOf, open: ST.open }; },
    _barAt: barAt, _premLines: premLines, _fallbackLines: fallbackLines, _ageOf: ageOf, _formingAt: formingAt, _focusText: focusText, _fromCandles: fromCandles, _fromAutochart: fromAutochart, _fromDaily: fromDaily, _emaOf: emaOf, _vwapOf: vwapOf };
})();
