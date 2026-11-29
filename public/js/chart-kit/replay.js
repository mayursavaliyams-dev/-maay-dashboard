/* public/js/chart-kit/replay.js — Pro Chart phase 6: Bar Replay (docs/CHART-KIT-PLAN-2026-11-29.md).
 *
 * ChartKitReplay.attach(kit, { onState }) → { start(fromTime, {minutes}), step(n), back(n), play(perSec), pause(), stop(),
 *                                             buy(), sell(), flat(), state(), summary() }
 * NO LOOK-AHEAD: the chart's data array (kit.state.data) holds only the bars up to the replay point, so indicators,
 * drawings' magnet / auto-Fib and the legend all see the past only. Live ticks, the 15 s refresh and older-history
 * loading are held off while a replay runs (kit.state.hold). Compare lines are hidden (they would show the future).
 * Intra-bar replay: with 1-minute rows given, a 15m bar is formed minute by minute (bucketOf from core.js).
 * PAPER ONLY, IN THE PAGE: buy / sell / flat at the replay close; nothing is sent to the bot or a broker.
 */
(function (root) {
  'use strict';
  function attach(kit, opts) {
    opts = opts || {};
    var R = null, hookErrors = 0;   // a failing display hook is counted, never thrown into the replay              // { full, fullVol, frames, i, timer, trades, pos }
    function emit() { if (opts.onState) try { opts.onState(state()); } catch (_) { hookErrors++; } }
    function bucket(t) { var CK = root.ChartKit; return CK && CK.bucketOf ? CK.bucketOf(t, kit.state.tf) : t; }

    /* frames: what the chart shows at each step. bar unit: k bars. minute unit: k whole bars + one partial bar */
    function buildFrames(full, startIdx, minutes) {
      var fr = [], i;
      if (minutes && minutes.length && typeof kit.state.tf === 'number' && kit.state.tf > 1) {
        var startT = full[startIdx].time, idxOf = {};
        for (i = 0; i < full.length; i++) idxOf[full[i].time] = i;
        var cur = null;
        for (i = 0; i < minutes.length; i++) {
          var m = minutes[i]; if (m.time < startT) continue;
          var b = bucket(m.time); if (idxOf[b] == null) continue;      // a minute outside the loaded bars
          if (!cur || cur.time !== b) cur = { time: b, open: m.open, high: m.high, low: m.low, close: m.close, v: m.v || 0 };
          else { cur = { time: b, open: cur.open, high: Math.max(cur.high, m.high), low: Math.min(cur.low, m.low), close: m.close, v: cur.v + (m.v || 0) }; }
          fr.push({ k: idxOf[b], part: cur, at: m.time });
        }
        if (fr.length) return fr;
      }
      for (i = startIdx; i < full.length; i++) fr.push({ k: i + 1, part: null, at: full[i].time });
      return fr;
    }
    function show() {
      var f = R.frames[R.i], st = kit.state;
      var data = R.full.slice(0, f.part ? f.k : f.k), vol = R.fullVol.filter(function (x) { return x.time < (f.part ? f.part.time : (R.full[f.k] ? R.full[f.k].time : Infinity)); });
      if (f.part) {
        data.push({ time: f.part.time, open: f.part.open, high: f.part.high, low: f.part.low, close: f.part.close });
        if (R.hasV) vol.push({ time: f.part.time, value: f.part.v, color: (f.part.close >= f.part.open ? '#26a69a' : '#ef5350') + '80' });
      }
      st.data = data; st.vol = vol;
      if (kit.repaint) kit.repaint();
      emit();
    }
    function last() { var d = kit.state.data; return d.length ? d[d.length - 1] : null; }
    function close() { var b = last(); return b ? b.close : null; }

    function start(fromTime, o) {
      o = o || {};
      if (R) stop();
      var st = kit.state; if (!st.data.length) return false;
      var full = st.data.slice(), fullVol = st.vol.slice(), idx = 0;
      for (var i = 0; i < full.length; i++) { if (full[i].time <= fromTime) idx = i; else break; }
      if (idx >= full.length - 1) idx = Math.max(0, full.length - 2);
      R = { full: full, fullVol: fullVol, frames: buildFrames(full, idx, o.minutes), i: 0, timer: null, trades: [], pos: null, hasV: fullVol.length > 0,
        unit: o.minutes && o.minutes.length ? '1m' : 'bar', lot: o.lot || null };
      st.hold = true;
      if (kit.setComparesVisible) kit.setComparesVisible(false);
      show();
      return true;
    }
    function step(n) { if (!R) return; n = n || 1; var j = Math.min(R.frames.length - 1, R.i + n); if (j === R.i) { pause(); emit(); return; } R.i = j; show(); }
    function back(n) { if (!R) return; R.i = Math.max(0, R.i - (n || 1)); show(); }
    function play(perSec) {
      if (!R) return; pause(); var ms = Math.max(20, Math.round(1000 / (perSec || 2)));
      R.timer = setInterval(function () { if (R.i >= R.frames.length - 1) { pause(); emit(); return; } step(1); }, ms);
      emit();
    }
    function pause() { if (R && R.timer) { clearInterval(R.timer); R.timer = null; } }
    function stop() {
      if (!R) return;
      pause(); flat();
      var st = kit.state; st.data = R.full; st.vol = R.fullVol; st.hold = false;
      var sum = summary(); R = null;
      if (kit.setComparesVisible) kit.setComparesVisible(true);
      if (kit.repaint) kit.repaint();
      if (opts.onState) try { opts.onState({ on: false, summary: sum }); } catch (_) { hookErrors++; }
    }
    /* paper positions: one at a time, 1 unit (× lot when known). sell while long = exit; sell while flat = short */
    function open(side) { var b = last(); R.pos = { side: side, entry: b.close, at: b.time }; }
    function exitPos() { var b = last(), p = R.pos; var pts = p.side === 'LONG' ? b.close - p.entry : p.entry - b.close; R.trades.push({ side: p.side, entry: p.entry, exit: b.close, inAt: p.at, outAt: b.time, pts: pts, pct: pts / p.entry * 100 }); R.pos = null; }
    function buy() { if (!R || close() == null) return; if (R.pos && R.pos.side === 'SHORT') exitPos(); else if (!R.pos) open('LONG'); emit(); }
    function sell() { if (!R || close() == null) return; if (R.pos && R.pos.side === 'LONG') exitPos(); else if (!R.pos) open('SHORT'); emit(); }
    function flat() { if (R && R.pos) exitPos(); }
    function summary() {
      if (!R) return null;
      var t = R.trades, pts = 0, pct = 0, w = 0;
      t.forEach(function (x) { pts += x.pts; pct += x.pct; if (x.pts > 0) w++; });
      var c = close(), openPts = R.pos && c != null ? (R.pos.side === 'LONG' ? c - R.pos.entry : R.pos.entry - c) : null;
      return { trades: t.length, wins: w, losses: t.length - w, points: pts, pct: pct, rupees: R.lot ? pts * R.lot : null, lot: R.lot, open: R.pos ? { side: R.pos.side, entry: R.pos.entry, pts: openPts } : null, list: t.slice() };
    }
    function state() {
      if (!R) return { on: false };
      var f = R.frames[R.i];
      return { on: true, hookErrors: hookErrors, i: R.i, n: R.frames.length, at: f.at, playing: !!R.timer, unit: R.unit, end: R.i >= R.frames.length - 1, summary: summary() };
    }
    return { start: start, step: step, back: back, play: play, pause: pause, stop: stop, buy: buy, sell: sell, flat: function () { flat(); emit(); }, state: state, summary: summary };
  }
  root.ChartKitReplay = { attach: attach };
})(typeof window !== 'undefined' ? window : this);
