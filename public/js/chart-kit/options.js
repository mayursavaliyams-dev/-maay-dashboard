/* public/js/chart-kit/options.js — Pro Chart phase 9: options tools (docs/CHART-KIT-PLAN-2026-11-29.md).
 *
 *   ChartKitOpt.attach(kit, { onInfo }) → { setEM(on), setOI(mode 'off'|'oi'|'chg'|'vol'), setOverlay(on), reload(), chain() }
 *     expected move = ATM straddle (CE + PE at the strike nearest spot) → band spot ± straddle to that expiry
 *     OI / OI-change / volume per strike drawn as bars on the price axis (CE right-red, PE left-green)
 *     CE / PE overlay = the ATM call and put prices as two lines on the left scale
 *   Pure helpers for tests: normChain, straddle, maxPain, pcr, bsPrice, impliedVol, payoff.
 *   Chain: stocks → /api/chart-kit/chain (Dhan, 60 s cache); indices → /api/option-chain-full (the bot's own).
 *   Read only. A strategy here is a sketch in the page — no order.
 */
(function (root) {
  'use strict';
  var INDICES = { NIFTY: 1, BANKNIFTY: 1, FINNIFTY: 1, MIDCPNIFTY: 1, SENSEX: 1, BANKEX: 1 };
  var css = function (n, d) { try { var v = getComputedStyle(document.documentElement).getPropertyValue(n).trim(); return v || d; } catch (_) { return d; } };

  /** either chain answer → { spot, expiry, lot, rows:[{strike, ce, pe}] } */
  function normChain(j) {
    if (!j || j.ok === false || !Array.isArray(j.rows)) return null;
    return { spot: j.spot, expiry: j.expiry || null, lot: j.lot || null, rows: j.rows.filter(function (r) { return r && Number.isFinite(r.strike); }).sort(function (a, b) { return a.strike - b.strike; }) };
  }
  function atmRow(c) { var best = null; c.rows.forEach(function (r) { if (!best || Math.abs(r.strike - c.spot) < Math.abs(best.strike - c.spot)) best = r; }); return best; }
  function straddle(c) {
    var r = atmRow(c); if (!r || !r.ce || !r.pe || !(r.ce.ltp > 0) || !(r.pe.ltp > 0)) return null;
    return { strike: r.strike, ce: r.ce.ltp, pe: r.pe.ltp, value: r.ce.ltp + r.pe.ltp, pct: (r.ce.ltp + r.pe.ltp) / c.spot * 100 };
  }
  /** the expiry price where option buyers' total payout is least */
  function maxPain(c) {
    var best = null;
    c.rows.forEach(function (x) {
      var pain = 0;
      c.rows.forEach(function (r) {
        if (r.ce && r.ce.oi > 0 && x.strike > r.strike) pain += (x.strike - r.strike) * r.ce.oi;
        if (r.pe && r.pe.oi > 0 && x.strike < r.strike) pain += (r.strike - x.strike) * r.pe.oi;
      });
      if (!best || pain < best.pain) best = { strike: x.strike, pain: pain };
    });
    return best ? best.strike : null;
  }
  function pcr(c) { var ce = 0, pe = 0; c.rows.forEach(function (r) { if (r.ce && r.ce.oi > 0) ce += r.ce.oi; if (r.pe && r.pe.oi > 0) pe += r.pe.oi; }); return ce > 0 ? pe / ce : null; }

  /* Black-Scholes (no dividend). S spot, K strike, T years, r rate, v vol */
  function ncdf(x) { var t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; }
  function bsPrice(type, S, K, T, r, v) {
    if (!(T > 0) || !(v > 0)) return Math.max(0, type === 'CE' ? S - K : K - S);
    var d1 = (Math.log(S / K) + (r + v * v / 2) * T) / (v * Math.sqrt(T)), d2 = d1 - v * Math.sqrt(T);
    return type === 'CE' ? S * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d2) : K * Math.exp(-r * T) * ncdf(-d2) - S * ncdf(-d1);
  }
  /** model IV by bisection; null when the price is below intrinsic or out of reach */
  function impliedVol(type, price, S, K, T, r) {
    if (!(price > 0) || !(S > 0) || !(T > 0)) return null;
    var intr = Math.max(0, type === 'CE' ? S - K * Math.exp(-r * T) : K * Math.exp(-r * T) - S);
    if (price < intr - 1e-9) return null;
    var lo = 0.001, hi = 5;
    if (bsPrice(type, S, K, T, r, hi) < price) return null;
    for (var i = 0; i < 80; i++) { var m = (lo + hi) / 2; if (bsPrice(type, S, K, T, r, m) > price) hi = m; else lo = m; }
    return (lo + hi) / 2;
  }
  /** legs [{type CE|PE|FUT, side 1 buy / −1 sell, strike, premium, qty (units)}] → P&L at expiry for price S */
  function payoffAt(legs, S) {
    var t = 0;
    legs.forEach(function (l) {
      var v = l.type === 'FUT' ? S : Math.max(0, l.type === 'CE' ? S - l.strike : l.strike - S);
      t += l.side * (v - (l.premium || 0)) * (l.qty || 1);
    });
    return t;
  }
  /** P&L today (model): each option valued with BSM at its IV and the days left */
  function payoffToday(legs, S, T, r) {
    var t = 0;
    legs.forEach(function (l) {
      var v = l.type === 'FUT' ? S : bsPrice(l.type, S, l.strike, T, r, (l.iv || 20) / 100);
      t += l.side * (v - (l.premium || 0)) * (l.qty || 1);
    });
    return t;
  }
  /** curve + max profit / loss (within ±range) + breakevens */
  function payoff(legs, spot, range) {
    range = range || 0.2;
    var lo = spot * (1 - range), hi = spot * (1 + range), n = 200, pts = [], i;
    for (i = 0; i <= n; i++) { var S = lo + (hi - lo) * i / n; pts.push([S, payoffAt(legs, S)]); }
    var be = [];
    for (i = 1; i < pts.length; i++) { var a = pts[i - 1], b = pts[i]; if ((a[1] < 0 && b[1] >= 0) || (a[1] >= 0 && b[1] < 0)) be.push(a[0] + (b[0] - a[0]) * (0 - a[1]) / (b[1] - a[1])); }
    var ys = pts.map(function (p) { return p[1]; });
    /* open-ended: a slope at either end means the profit / loss keeps growing past the range */
    var slopeHi = payoffAt(legs, hi * 1.5) - payoffAt(legs, hi), slopeLo = payoffAt(legs, lo * 0.5) - payoffAt(legs, lo);
    return { pts: pts, maxProfit: slopeHi > 1e-9 || slopeLo > 1e-9 ? Infinity : Math.max.apply(null, ys), maxLoss: slopeHi < -1e-9 || slopeLo < -1e-9 ? -Infinity : Math.min.apply(null, ys), breakevens: be };
  }

  function attach(kit, opts) {
    opts = opts || {};
    var chart = kit.chart, st = kit.state;
    var S = { em: false, oi: 'off', overlay: false, chain: null, err: null, req: null, key: null, ovl: null };
    var Y = function (p) { var m = kit.main(); return m ? m.priceToCoordinate(p) : null; };
    function info() {
      if (!opts.onInfo) return;
      var c = S.chain;
      if (!c) return opts.onInfo(S.err ? { error: S.err } : {});
      var sd = straddle(c);
      opts.onInfo({ expiry: c.expiry, spot: c.spot, straddle: sd, maxPain: maxPain(c), pcr: pcr(c), lot: c.lot });
    }
    function underlying() {
      var o = kit.optsOf ? kit.optsOf() : {};
      if (o.strike != null || o.rolling || st.spread) return null;   // an option or spread chart: tools belong on the stock chart
      return st.sym;
    }
    function load() {
      var sym = underlying(); if (!sym || !(S.em || S.oi !== 'off' || S.overlay)) { redraw(); return Promise.resolve(); }
      var key = sym + '|' + (opts.expiry ? opts.expiry() : '');
      if (S.key === key && S.chain) { redraw(); return Promise.resolve(); }
      S.key = key; S.err = null;
      var exp = opts.expiry ? opts.expiry() : null;
      var url = INDICES[sym] ? '/api/option-chain-full?inst=' + sym + '&depth=15' : '/api/chart-kit/chain?symbol=' + encodeURIComponent(sym) + (exp ? '&expiry=' + exp : '');
      return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
        if (S.key !== key) return;
        if (j && j.error && !j.rows) { S.chain = null; S.err = j.error; }
        else { S.chain = normChain(INDICES[sym] ? { ok: true, spot: j.spot, expiry: j.expiry, rows: j.rows } : j); if (!S.chain) S.err = (j && j.error) || 'ડેટા મળ્યો નથી'; }
        redraw(); info(); paintOverlay();
      }).catch(function (e) { S.err = String(e && e.message || e); info(); });
    }
    function paintOverlay() {
      if (S.ovl) { S.ovl.forEach(function (x) { try { chart.removeSeries(x); } catch (e) { S.err = 'overlay remove: ' + e.message; } }); S.ovl = null; }
      if (!S.overlay || !S.chain || !kit.fetchRaw) return;
      var sd = straddle(S.chain); if (!sd) return;
      var mk = function (type, color) {
        var s = chart.addSeries(LightweightCharts.LineSeries, { color: color, lineWidth: 1.5, priceScaleId: 'left', title: sd.strike + ' ' + type, priceLineVisible: false });
        kit.fetchRaw({ strike: String(sd.strike), type: type, expiry: S.chain.expiry || '', limit: String(Math.max(300, st.data.length)) }).then(function (j) {
          if (!j || !j.ok) return; s.setData(j.t.map(function (t, i) { return { time: t, value: j.c[i] }; }));
        }).catch(function (e) { S.err = 'overlay ' + e.message; });
        return s;
      };
      chart.applyOptions({ leftPriceScale: { visible: true } });
      S.ovl = [mk('CE', '#ef5350'), mk('PE', '#26a69a')];
    }
    function draw(ctx, w) {
      var c = S.chain; if (!c) return;
      ctx.font = '10px ui-monospace, Consolas, monospace'; ctx.textBaseline = 'middle';
      if (S.em) {
        var sd = straddle(c);
        if (sd) {
          var yU = Y(c.spot + sd.value), yD = Y(c.spot - sd.value), yS = Y(c.spot);
          if (yU != null && yD != null) {
            ctx.fillStyle = 'rgba(41,98,255,.08)'; ctx.fillRect(0, Math.min(yU, yD), w, Math.abs(yD - yU));
            ctx.strokeStyle = 'rgba(41,98,255,.7)'; ctx.setLineDash([6, 4]);
            [yU, yD].forEach(function (y) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); });
            ctx.setLineDash([]); ctx.fillStyle = css('--text', '#ddd');
            ctx.fillText('+EM ' + (c.spot + sd.value).toFixed(1) + ' (' + sd.pct.toFixed(1) + '%, ' + (c.expiry || '') + ')', 8, yU - 8);
            ctx.fillText('−EM ' + (c.spot - sd.value).toFixed(1), 8, yD + 9);
            if (yS != null) { ctx.fillStyle = 'rgba(41,98,255,.6)'; ctx.fillText('spot ' + c.spot, 8, yS - 8); }
          }
        }
      }
      if (S.oi !== 'off') {
        var get = function (leg) { if (!leg) return 0; return S.oi === 'oi' ? leg.oi || 0 : S.oi === 'chg' ? leg.changeOI || 0 : leg.volume || 0; };
        var mx = 0; c.rows.forEach(function (r) { mx = Math.max(mx, Math.abs(get(r.ce)), Math.abs(get(r.pe))); });
        if (!mx) return;
        var width = Math.min(160, w * 0.18), x0 = w - 70, mp = maxPain(c);
        c.rows.forEach(function (r) {
          var y = Y(r.strike); if (y == null) return;
          var ce = get(r.ce), pe = get(r.pe);
          ctx.fillStyle = ce >= 0 ? 'rgba(239,83,80,.55)' : 'rgba(239,83,80,.25)'; ctx.fillRect(x0 - Math.abs(ce) / mx * width, y - 3, Math.abs(ce) / mx * width, 3);
          ctx.fillStyle = pe >= 0 ? 'rgba(38,166,154,.6)' : 'rgba(38,166,154,.25)'; ctx.fillRect(x0 - Math.abs(pe) / mx * width, y, Math.abs(pe) / mx * width, 3);
          if (r.strike === mp) { ctx.fillStyle = '#f6c343'; ctx.fillText('max pain', x0 - width - 52, y); }
        });
        ctx.fillStyle = css('--muted', '#888'); ctx.fillText((S.oi === 'oi' ? 'OI' : S.oi === 'chg' ? 'OI ફેરફાર' : 'Volume') + ': CE લાલ · PE લીલો', x0 - width, 14);
      }
    }
    var renderer = { draw: function (target) { target.useMediaCoordinateSpace(function (sc) { sc.context.save(); try { draw(sc.context, sc.mediaSize.width); } catch (e) { S.err = String(e && e.message || e); } sc.context.restore(); }); } };
    var view = { renderer: function () { return renderer; }, zOrder: function () { return 'top'; } };
    kit.attachPrimitive({ paneViews: function () { return [view]; }, updateAllViews: function () {}, attached: function (p) { S.req = p.requestUpdate; }, detached: function () { S.req = null; } });
    function redraw() { if (S.req) S.req(); }
    return {
      setEM: function (on) { S.em = !!on; load(); },
      setOI: function (m) { S.oi = m || 'off'; load(); },
      setOverlay: function (on) { S.overlay = !!on; if (S.chain) paintOverlay(); load(); },
      reload: function () { S.key = null; S.chain = null; if (S.ovl) paintOverlay(); return load(); },
      chain: function () { return S.chain; },
    };
  }
  root.ChartKitOpt = { attach: attach, normChain: normChain, straddle: straddle, maxPain: maxPain, pcr: pcr, bsPrice: bsPrice, impliedVol: impliedVol, payoff: payoff, payoffAt: payoffAt, payoffToday: payoffToday, INDICES: INDICES };
})(typeof window !== 'undefined' ? window : this);
