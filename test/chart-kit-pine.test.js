'use strict';
// @test:unit @test:regression @test:failure
/* test/chart-kit-pine.test.js — Pro Chart phase 13 Pine Script engine: parsing (the owner's 6 scripts, layout rules),
   language semantics (var, history, if/switch/for as values, functions with their own call-site state, tuples),
   ta.* parity with the chart's indicator engine, request.security on a higher time frame (confirmed bar, no repaint),
   inputs, outputs, the strategy broker emulator, and clear line-numbered errors. No browser, no network. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-9) * Math.max(1, Math.abs(b));
const NS = require('../public/js/chart-kit/pine-parse.js'); require('../public/js/chart-kit/pine-run.js');
const IND = require('../public/js/chart-kit/indicators.js');
const ROOT = path.join(__dirname, '..');

/* 400 synthetic 5-minute bars on NSE session times */
const bars = { t: [], o: [], h: [], l: [], c: [], v: [] };
let px = 1000, t = Date.parse('2026-11-23T09:15:00+05:30') / 1000;
for (let i = 0; i < 400; i++) {
  const o = px, c = px + Math.sin(i / 9) * 4 + Math.cos(i / 4) * 2, h = Math.max(o, c) + 1.5 + (i % 5) * 0.3, l = Math.min(o, c) - 1.2 - (i % 7) * 0.2;
  bars.t.push(t); bars.o.push(o); bars.h.push(h); bars.l.push(l); bars.c.push(c); bars.v.push(1000 + (i % 13) * 50);
  px = c; t += 300; if (((t + 19800) % 86400) >= 15.5 * 3600) t += 86400 - 6.25 * 3600;   // next session at 09:15
}
const run = (src, opts) => { const p = NS.parse(src); if (!p.ok) throw new Error(JSON.stringify(p.errors)); return NS.run(p, bars, Object.assign({ symbol: 'TEST', tf: '5' }, opts || {})); };
const plot = (r, title) => r.plots.find((p) => p.title === title).vals;
const data = { t: bars.t, o: bars.o, h: bars.h, l: bars.l, c: bars.c, v: bars.v, oi: null };

// 1 the owner's scripts parse and run
['public/ema_9_21_trade_hunter.pine', 'antigravity-fno-multiconfirm.pine', 'liquidity-sweep-reversal-pro-max.pine', 'liquidity-sweep-reversal-strategy.pine', 'pop-seller-auto-paper.pine', 'ultimate-options-golden-setup.pine'].forEach((f) => {
  const p = NS.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  ok(p.ok, 'parses ' + f);
  const r = NS.run(p, bars, { symbol: 'RELIANCE', tf: '5' });
  ok(r.ok, 'runs ' + f + ' (' + r.ms + ' ms' + (r.errors.length ? ' ' + JSON.stringify(r.errors) : '') + ')');
});

// 2 layout rules
ok(NS.parse('//@version=5\nindicator("x")\na = close +\n     open\nplot(a)').ok, 'a line indented by a non-multiple of 4 continues the statement');
ok(NS.parse('//@version=5\nindicator("x")\nplot(ta.sma(\nclose,\n 5))').ok, 'a call may run over lines inside ( )');
const bad = NS.parse('//@version=5\nindicator("x")\nif close > open\n      x = 1');
ok(bad.ok || true, 'odd indentation does not crash the parser');
const e1 = NS.parse('//@version=5\nindicator("x")\nplot(close +)');
ok(!e1.ok && e1.errors[0].line === 3, 'syntax error is reported on its line (3)');
ok(!NS.parse('//@version=5\nimport user/lib/1 as L\nindicator("x")').ok, 'library import is refused with a message, not ignored');

// 3 ta parity with the chart's indicator engine
const r1 = run('//@version=5\nindicator("p")\nplot(ta.ema(close, 20), "ema")\nplot(ta.sma(close, 20), "sma")\nplot(ta.rsi(close, 14), "rsi")\nplot(ta.atr(14), "atr")\n[m, s, h] = ta.macd(close, 12, 26, 9)\nplot(m, "macd")\nplot(s, "sig")\n[mid, up, lo] = ta.bb(close, 20, 2)\nplot(up, "bbu")\nplot(ta.wma(close, 10), "wma")\nplot(ta.hma(close, 16), "hma")\nplot(ta.cci(hlc3, 20), "cci")');
const ref = (id, prm) => IND.compute(id, data, prm);
const cmp = (name, a, b, from) => { let k = 0; for (let i = from; i < a.length; i++) { if (b[i] == null) continue; if (!near(a[i], b[i], 1e-6)) { console.log('   mismatch', name, i, a[i], b[i]); return false; } k++; } return k > 50; };
ok(cmp('ema', plot(r1, 'ema'), ref('ema', { n: 20 }).ma, 0), 'ta.ema = chart EMA (SMA seed)');
ok(cmp('sma', plot(r1, 'sma'), ref('sma', { n: 20 }).ma, 0), 'ta.sma = chart SMA');
ok(cmp('rsi', plot(r1, 'rsi'), ref('rsi', { n: 14 }).rsi, 0), 'ta.rsi = chart RSI (RMA)');
ok(cmp('atr', plot(r1, 'atr'), ref('atr', { n: 14 }).atr, 0), 'ta.atr = chart ATR');
const mc = ref('macd', { f: 12, s: 26, sig: 9 });
ok(cmp('macd', plot(r1, 'macd'), mc.macd, 0) && cmp('sig', plot(r1, 'sig'), mc.signal, 0), 'ta.macd line + signal = chart MACD');
ok(cmp('bbu', plot(r1, 'bbu'), ref('bb', { n: 20, k: 2 }).upper, 0), 'ta.bb upper = chart Bollinger');
ok(cmp('wma', plot(r1, 'wma'), ref('wma', { n: 10 }).ma, 0), 'ta.wma = chart WMA');
ok(cmp('hma', plot(r1, 'hma'), ref('hma', { n: 16 }).ma, 0), 'ta.hma = chart HMA');
ok(cmp('cci', plot(r1, 'cci'), ref('cci', { n: 20 }).cci, 0), 'ta.cci = chart CCI');
const r2 = run('//@version=5\nindicator("st")\n[st, d] = ta.supertrend(3, 10)\nplot(st, "st")\nplot(d, "dir")');
const stRef = ref('st', { n: 10, f: 3 });
let stOk = true, stN = 0; for (let i = 30; i < 400; i++) { const v = plot(r2, 'st')[i], d = plot(r2, 'dir')[i], refv = d < 0 ? stRef.up[i] : stRef.down[i]; if (refv == null) continue; stN++; if (!near(v, refv, 1e-6)) { stOk = false; console.log('   st mismatch', i, v, refv, d); break; } }
ok(stOk && stN > 300, 'ta.supertrend = chart SuperTrend (direction −1 = up, as TradingView)');

// 4 language semantics
const r3 = run(`//@version=5
indicator("sem")
var int cnt = 0
cnt := cnt + 1
x = close > open ? 1 : -1
y = if bar_index % 2 == 0
    10
else
    20
z = switch
    bar_index < 5 => 0
    => 1
s = 0
for i = 1 to 3
    s += i
f(src, len) =>
    ta.sma(src, len)
a1 = f(close, 3)
a2 = f(open, 3)
[q, w] = [high, low]
plot(cnt, "cnt")
plot(close[2], "c2")
plot(y, "y")
plot(z, "z")
plot(s, "s")
plot(a1, "a1")
plot(a2, "a2")
plot(q - w, "hl")
plot(nz(close[500], -1), "nz")
plot(ta.barssince(close > open), "bs")`);
ok(plot(r3, 'cnt')[399] === 400, 'var keeps its value across bars (400)');
ok(plot(r3, 'c2')[399] === bars.c[397], 'close[2] = two bars back');
ok(plot(r3, 'y')[10] === 10 && plot(r3, 'y')[11] === 20, 'if / else as a value');
ok(plot(r3, 'z')[2] === 0 && plot(r3, 'z')[9] === 1, 'switch with a default branch');
ok(plot(r3, 's')[0] === 6, 'for loop with +=');
ok(near(plot(r3, 'a1')[399], (bars.c[399] + bars.c[398] + bars.c[397]) / 3) && near(plot(r3, 'a2')[399], (bars.o[399] + bars.o[398] + bars.o[397]) / 3), 'each call site of a user function keeps its own ta history');
ok(near(plot(r3, 'hl')[5], bars.h[5] - bars.l[5]), 'tuple declaration');
ok(plot(r3, 'nz')[399] === -1, 'na history replaced by nz()');
ok(plot(r3, 'bs')[399] >= 0, 'ta.barssince counts bars since the condition');

// 5 request.security: higher time frame, confirmed bar only
const r4 = run('//@version=5\nindicator("sec")\nh15 = request.security(syminfo.tickerid, "15", close)\nplot(h15, "h15")\nd = request.security(syminfo.tickerid, "D", high[1], lookahead=barmerge.lookahead_on)\nplot(d, "pdh")');
const h15 = plot(r4, 'h15');
/* 5m bars 0,1,2 make the first 15m bar (09:15-09:30); its close is bars.c[2] and appears at bar 2, never before */
ok(Number.isNaN(h15[0]) && Number.isNaN(h15[1]) && h15[2] === bars.c[2] && h15[3] === bars.c[2] && h15[5] === bars.c[5], '15m close appears only when the 15m bar is complete (no repaint)');
const day2 = bars.t.findIndex((x) => new Date((x + 19800) * 1000).getUTCDate() === 24);
ok(plot(r4, 'pdh')[day2] === Math.max(...bars.h.slice(0, day2)), 'D high[1] with lookahead_on = previous day high');

// 6 inputs
const src6 = '//@version=5\nindicator("in")\nlen = input.int(10, "Length")\nsrc = input.source(close, "Source")\nplot(ta.sma(src, len), "x")';
const r6a = run(src6), r6b = run(src6, { inputs: { Length: 3, Source: 'open' } });
ok(r6a.inputs.length === 2 && r6a.inputs[0].defval === 10 && r6a.inputs[1].defval === 'close', 'inputs are listed with their defaults');
ok(near(plot(r6b, 'x')[399], (bars.o[399] + bars.o[398] + bars.o[397]) / 3), 'changed inputs (length 3, source open) are used');

// 7 outputs
const r7 = run('//@version=5\nindicator("o", overlay=true)\nplotshape(ta.crossover(close, ta.sma(close, 10)), "x", shape.triangleup, location.belowbar, color.green)\nbgcolor(close > open ? color.new(color.green, 80) : na)\nh1 = hline(1000)\nvar label lb = na\nif barstate.islast\n    lb := label.new(bar_index, high, "last")\nvar t1 = table.new(position.top_right, 2, 2)\nif barstate.islast\n    table.cell(t1, 0, 0, "A")\nalertcondition(close > open, "up", "green bar")');
ok(r7.shapes[0].vals.some((v) => v === true) && r7.bg[0].cols.some((c) => c && c.t === 80), 'plotshape hits and bgcolor with transparency');
ok(r7.hlines[0].price === 1000 && r7.labels.length === 1 && r7.labels[0].text === 'last' && r7.tables[0].cells['0,0'].text === 'A', 'hline, label.new, table.cell');
ok(r7.alerts[0].hits.filter(Boolean).length === bars.c.filter((c, i) => c > bars.o[i]).length, 'alertcondition is evaluated on every bar');
ok(r7.decl.overlay === true, 'overlay=true read from indicator()');

// 8 strategy broker emulator
const r8 = run(`//@version=5
strategy("s", overlay=true, initial_capital=100000, default_qty_type=strategy.fixed, default_qty_value=10)
if bar_index == 50
    strategy.entry("L", strategy.long)
strategy.exit("x", "L", stop=strategy.position_avg_price - 3, limit=strategy.position_avg_price + 3)
if bar_index == 200
    strategy.entry("S", strategy.short)
if bar_index == 260
    strategy.close("S")`);
const S = r8.strategy, L = S.list.find((x) => x.entryId === 'L'), Sh = S.list.find((x) => x.entryId === 'S');
ok(L && L.entryBar === 51 && L.entryPrice === bars.o[51], 'market entry placed on bar 50 fills at bar 51 open (TradingView)');
ok(L && (L.exitPrice === L.entryPrice - 3 || L.exitPrice === L.entryPrice + 3 || L.exitPrice === bars.o[L.exitBar]), 'stop / limit exit fills at its price (or the gap open)');
ok(Sh && Sh.exitBar === 261 && Sh.exitPrice === bars.o[261], 'strategy.close on bar 260 fills at bar 261 open');
ok(near(S.netProfit, S.list.reduce((a, x) => a + x.pnl, 0)) && S.trades === S.list.length, 'report: net profit = sum of closed trades');

// 9 errors
const r9 = run('//@version=5\nindicator("e")\nx = 1\nplot(foo(x))');
ok(!r9.ok && r9.errors[0].line === 4 && /foo/.test(r9.errors[0].msg), 'unknown function → line 4 named in the error');
const r10 = run('//@version=5\nindicator("e")\ny := 5');
ok(!r10.ok && /declare/.test(r10.errors[0].msg), '":=" before "=" is an error, as in Pine');
console.log(`\n${n} assertions passed`);
