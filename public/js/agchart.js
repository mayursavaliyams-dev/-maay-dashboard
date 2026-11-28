/* agchart.js — one candle chart, used by every page that needs one.
 *
 * WHY THIS FILE EXISTS
 * The chart had been written inline in stock.html. Copying those ~200 lines
 * into ami-signals.html and option-chains.html would have meant three copies of
 * the aggregation rules and three places for them to drift apart — and the
 * rules are the part that has to stay honest. One module, one set of rules.
 *
 * Renders with TradingView's Lightweight Charts (Apache 2.0, free), loaded from
 * /vendor/lightweight-charts.js — the copy this project already self-hosts, not
 * a CDN, so the chart keeps working offline.
 *
 * THE ONE THING IT WILL NOT DO
 * Candles come from /api/stock/candles at whatever resolution the source holds:
 * 5-minute from AmiBroker's export, or daily from the fallback. Higher
 * timeframes are built by exact roll-up — first open, highest high, lowest low,
 * last close, summed volume.
 *
 * Lower timeframes are refused. A 1-minute candle cannot be recovered from
 * 5-minute bars; that information never existed. So 1m renders disabled with a
 * reason on hover rather than as four invented bars out of every five.
 *
 * TIME
 * The export writes IST wall-clock with no zone and the API returns it parsed
 * as UTC, so the chart displays UTC and every bar lands on the clock time the
 * export wrote. Localising would shift everything by 5.5 hours invisibly.
 *
 * USE
 *   const c = AGChart.mount(document.getElementById('box'), 'ITC');
 *   c.setSymbol('RELIANCE');   c.destroy();
 */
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

  const TFS = [
    { m: 1, label: '1m' }, { m: 5, label: '5m' }, { m: 15, label: '15m' },
    { m: 30, label: '30m' }, { m: 60, label: '1h' }, { m: 1440, label: '1D' },
    { m: 10080, label: '1W' },
  ];
  const RANGES = [
    { d: 1, label: '1D' }, { d: 5, label: '5D' }, { d: 22, label: '1M' },
    { d: 66, label: '3M' }, { d: 0, label: 'All' },
  ];

  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmt = v => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  /* Exact OHLCV roll-up — nothing interpolated. */
  function aggregate(raw, tfMin, srcMin) {
    if (tfMin <= srcMin) return raw;
    const bucket = (t) => {
      if (tfMin >= 10080) {
        const d = new Date(t), day = d.getUTCDay();
        d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((day + 6) % 7)); return d.getTime();
      }
      if (tfMin >= 1440) { const d = new Date(t); d.setUTCHours(0, 0, 0, 0); return d.getTime(); }
      const ms = tfMin * 60000; return Math.floor(t / ms) * ms;
    };
    const out = []; let cur = null;
    for (const k of raw) {
      const b = bucket(k.t);
      if (!cur || cur.t !== b) { if (cur) out.push(cur); cur = { t: b, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v || 0 }; }
      else { if (k.h > cur.h) cur.h = k.h; if (k.l < cur.l) cur.l = k.l; cur.c = k.c; cur.v += (k.v || 0); }
    }
    if (cur) out.push(cur);
    return out;
  }

  const CSS_ID = 'agchart-css';
  function ensureCss() {
    if (document.getElementById(CSS_ID)) return;
    const st = document.createElement('style'); st.id = CSS_ID;
    st.textContent = `
.agc{ font-family:inherit; }
.agc-meta{ font-size:.72rem; color:var(--muted); line-height:1.55; margin:0 0 6px; }
.agc-meta b{ color:var(--text); }
.agc-meta .bad{ color:var(--loss); }
.agc-tb{ display:flex; gap:14px; align-items:flex-end; flex-wrap:wrap; padding:2px 0 8px; }
.agc-lbl{ font-size:.6rem; color:var(--muted); font-weight:800; letter-spacing:.6px; text-transform:uppercase; margin-bottom:3px; }
.agc-g{ display:flex; gap:3px; background:var(--panel2); border:1px solid var(--border); border-radius:7px; padding:3px; }
.agc-g button{ background:none; border:0; color:var(--muted); font-family:ui-monospace,monospace; font-size:.74rem;
  font-weight:850; padding:5px 10px; border-radius:5px; cursor:pointer; }
.agc-g button:hover:not(:disabled){ color:var(--text); background:var(--bg2); }
.agc-g button.on{ color:var(--text); background:var(--cyan); }
.agc-g button:disabled{ opacity:.3; cursor:not-allowed; }
.agc-box{ width:100%; position:relative; }
.agc-lg{ position:absolute; left:10px; top:8px; z-index:4; font-family:ui-monospace,monospace;
  font-size:.76rem; font-weight:850; color:var(--text); pointer-events:none; background:var(--panel); padding:3px 5px; border-radius:4px; }
.agc-lg .up{ color:var(--gain); } .agc-lg .dn{ color:var(--loss); } .agc-lg .sym{ color:var(--cyan); }
.agc-lg .built{ color:var(--muted); font-weight:700; }
.agc-note{ font-size:.66rem; color:var(--muted); line-height:1.5; margin-top:6px; }`;
    document.head.appendChild(st);
  }

  function mount(root, symbol, opts) {
    opts = opts || {};
    ensureCss();
    const height = opts.height || 460;

    root.classList.add('agc');
    root.innerHTML = `
      <div class="agc-meta">loading candles…</div>
      <div class="agc-tb"></div>
      <div class="agc-box" style="height:${height}px"><div class="agc-lg"></div></div>
      <div class="agc-note"></div>`;
    const $meta = root.querySelector('.agc-meta');
    const $tb = root.querySelector('.agc-tb');
    const $box = root.querySelector('.agc-box');
    const $lg = root.querySelector('.agc-lg');
    const $note = root.querySelector('.agc-note');

    let chart = null, series = null, vol = null;
    let raw = null, srcMin = 5, tf = 5, ctype = 'candles', sym = symbol, meta = null;

    function toolbar() {
      $tb.innerHTML = `
        <div><div class="agc-lbl">Timeframe</div><div class="agc-g agc-tf">${
          TFS.map(t => {
            const below = t.m < srcMin;
            const tip = below
              ? `the source is ${srcMin >= 1440 ? 'daily' : srcMin + '-minute'} data — a ${t.label} candle cannot be built from it`
              : (t.m === srcMin ? 'native resolution of this data' : `built up from ${srcMin}-minute bars`);
            return `<button data-tf="${t.m}" class="${tf === t.m ? 'on' : ''}" ${below ? 'disabled' : ''} title="${esc(tip)}">${t.label}</button>`;
          }).join('')}</div></div>
        <div><div class="agc-lbl">Type</div><div class="agc-g agc-ct">
          <button data-ct="candles" class="${ctype === 'candles' ? 'on' : ''}">Candles</button>
          <button data-ct="line" class="${ctype === 'line' ? 'on' : ''}">Line</button>
        </div></div>
        <div><div class="agc-lbl">Range</div><div class="agc-g agc-rg">
          ${RANGES.map(r => `<button data-rg="${r.d}">${r.label}</button>`).join('')}
        </div></div>`;
      $tb.querySelector('.agc-tf').onclick = e => {
        const b = e.target.closest('button'); if (!b || b.disabled) return;
        tf = +b.dataset.tf; toolbar(); paint();
      };
      $tb.querySelector('.agc-ct').onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        ctype = b.dataset.ct; toolbar(); paint();
      };
      $tb.querySelector('.agc-rg').onclick = e => {
        const b = e.target.closest('button'); if (!b || !chart) return;
        const days = +b.dataset.rg;
        if (!days) { chart.timeScale().fitContent(); return; }
        const last = raw[raw.length - 1].t;
        chart.timeScale().setVisibleRange({
          from: Math.floor((last - days * 86400000) / 1000), to: Math.floor(last / 1000) });
      };
    }

    function paint() {
      if (chart) { try { chart.remove(); } catch (e) { agCatch('agchart.remove', e, 'chart already removed (the library throws on a second remove); the reference is dropped next'); } chart = null; }
      while ($box.firstChild && !$box.firstChild.classList?.contains('agc-lg')) $box.removeChild($box.firstChild);

      const data = aggregate(raw, tf, srcMin);
      const intraday = tf < 1440;
      const styles = getComputedStyle(document.documentElement);
      const theme = name => styles.getPropertyValue(name).trim();

      chart = LightweightCharts.createChart($box, {
        layout: { background: { color: theme('--panel') }, textColor: theme('--muted'), fontFamily: 'ui-monospace,monospace' },
        grid: { vertLines: { color: theme('--border') }, horzLines: { color: theme('--border') } },
        rightPriceScale: { borderColor: theme('--border2'), scaleMargins: { top: 0.06, bottom: 0.26 } },
        timeScale: { borderColor: theme('--border2'), timeVisible: intraday, secondsVisible: false, rightOffset: 6 },
        crosshair: { mode: LightweightCharts.CrosshairMode.Normal,
          vertLine: { color: theme('--cyan'), width: 1, style: 2, labelBackgroundColor: theme('--cyan') },
          horzLine: { color: theme('--cyan'), width: 1, style: 2, labelBackgroundColor: theme('--cyan') } },
        localization: { locale: 'en-IN' },
        autoSize: true,
      });

      const seen = new Set(), bars = [], vols = [];
      for (const k of data) {
        const t = Math.floor(k.t / 1000);
        if (seen.has(t)) continue;      // the library needs strictly ascending unique times
        seen.add(t);
        bars.push({ time: t, open: k.o, high: k.h, low: k.l, close: k.c });
        if (k.v != null) vols.push({ time: t, value: k.v,
          color: k.c >= k.o ? theme('--gain') + '55' : theme('--loss') + '55' });
      }

      if (ctype === 'line') {
        series = chart.addLineSeries({ color: theme('--cyan'), lineWidth: 2 });
        series.setData(bars.map(b => ({ time: b.time, value: b.close })));
      } else {
        series = chart.addCandlestickSeries({
          upColor: theme('--gain'), downColor: theme('--loss'), borderUpColor: theme('--gain'),
          borderDownColor: theme('--loss'), wickUpColor: theme('--gain'), wickDownColor: theme('--loss') });
        series.setData(bars);
      }
      if (vols.length) {
        vol = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol' });
        vol.setData(vols);
        chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      }
      chart.timeScale().fitContent();

      const tfLabel = (TFS.find(t => t.m === tf) || {}).label || tf + 'm';
      const built = tf > srcMin ? ` <span class="built">(built from ${srcMin}m)</span>` : '';
      const show = b => {
        if (!b) { $lg.innerHTML = ''; return; }
        if (ctype === 'line' || b.open === undefined) {
          $lg.innerHTML = `<span class="sym">${esc(sym)}</span> ${tfLabel}${built}  ${fmt(b.value ?? b.close)}`;
          return;
        }
        const up = b.close >= b.open;
        $lg.innerHTML = `<span class="sym">${esc(sym)}</span> ${tfLabel}${built}  `
          + `O ${fmt(b.open)}  H ${fmt(b.high)}  L ${fmt(b.low)}  `
          + `<span class="${up ? 'up' : 'dn'}">C ${fmt(b.close)}</span>`;
      };
      show(bars[bars.length - 1]);
      chart.subscribeCrosshairMove(p => {
        if (!p || !p.time) { show(bars[bars.length - 1]); return; }
        show(p.seriesData.get(series));
      });
    }

    async function load() {
      if (typeof LightweightCharts === 'undefined') {
        $meta.innerHTML = '<b>Chart library did not load.</b> /vendor/lightweight-charts.js is missing or blocked.';
        return;
      }
      $meta.textContent = 'loading candles…';
      let r;
      try {
        r = await fetch('/api/stock/candles?symbol=' + encodeURIComponent(sym) + '&limit=5000',
                        { cache: 'no-store' }).then(x => x.json());
      } catch (e) { $meta.textContent = 'Could not load candles: ' + e.message; return; }

      if (!r.ok) {
        raw = null;
        $meta.innerHTML = `<b>No candles for ${esc(sym)}.</b> ${esc(r.detail || r.error || '')}`;
        $tb.innerHTML = ''; $note.textContent = '';
        if (chart) { try { chart.remove(); } catch (e) { agCatch('agchart.remove', e, 'chart already removed (the library throws on a second remove); the reference is dropped next'); } chart = null; }
        return;
      }

      raw = r.candles; meta = r; srcMin = r.intervalMin || 5;
      tf = srcMin;                     // open at the data's own resolution
      const age = r.fileAgeMin == null ? null
        : (r.fileAgeMin >= 60 ? Math.round(r.fileAgeMin / 60) + 'h' : r.fileAgeMin + 'm');
      $meta.innerHTML =
        `<b>${esc(r.sourceLabel || r.source)}</b> · ${r.bars} bars`
        + ` · native <b>${srcMin >= 1440 ? 'daily' : srcMin + '-minute'}</b>`
        + (age ? ` · file written <b class="${r.stale ? 'bad' : ''}">${age} ago</b>` : '')
        + ` · ${new Date(r.first).toLocaleDateString('en-IN')} → ${new Date(r.last).toLocaleString('en-IN')}`
        + (r.stale ? ` <b class="bad">— STALE, this is not live</b>` : '');
      $note.textContent = [r.note, r.timeNote].filter(Boolean).join(' ');
      $box.style.opacity = r.stale ? '0.93' : '1';
      toolbar(); paint();
    }

    load();
    return {
      setSymbol(s) { if (!s || s === sym) return; sym = s; load(); },
      symbol() { return sym; },
      destroy() { if (chart) { try { chart.remove(); } catch (e) { agCatch('agchart.remove', e, 'chart already removed (the library throws on a second remove); the reference is dropped next'); } chart = null; } root.innerHTML = ''; },
    };
  }

  window.AGChart = { mount, aggregate, TFS };
})();
