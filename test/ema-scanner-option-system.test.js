'use strict';
/* @test:unit @test:regression @test:integration — 2026-10-09 (docs/206): the option-system precedence layer in
   ema-scanner/config.js. config/option-system.json values OVERRIDE config/ema-scanner.json for every 'wired' key;
   'held' keys keep the scanner's own value. Proves: (1) with the shipped files the layered config is IDENTICAL to the
   un-layered one (deepEqual) and the indicators computed from both are byte-identical; (2) a changed option-system
   value reaches the scanner exactly as the same change made in config/ema-scanner.json would (precedence + parity);
   (3) a held key does not move the scanner; (4) a broken option-system file stops load() loudly; (5) a saved change
   drops the cache. Lives with the scanner (removed with it — test/ema-scanner.test.js rollback rule).
   No broker call; temp files only. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const ROOT = path.join(__dirname, '..');
const OC = require(path.join(ROOT, 'option-config.js'));
const CFGMOD = require(path.join(ROOT, 'ema-scanner', 'config.js'));
const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const RAW = JSON.parse(fs.readFileSync(CFGMOD.DEFAULT_FILE, 'utf8'));
const SYS = JSON.parse(fs.readFileSync(OC.DEFAULT_FILE, 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));

/* deterministic 5-min bars: a random walk with volume, 400 bars (enough for the 200-bar warm-up) */
function bars(N = 400, seed = 7) {
  let s = seed, p = 1000; const out = [];
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  for (let k = 0; k < N; k++) {
    const o = p, c = Math.round((p + (rnd() - 0.5) * 8) * 100) / 100;
    const h = Math.max(o, c) + Math.round(rnd() * 300) / 100, l = Math.min(o, c) - Math.round(rnd() * 300) / 100;
    out.push({ t: Date.UTC(2026, 8, 1) + k * 300e3, tf: 5, day: '2026-09-01', o, h, l, c, v: 1000 + Math.round(rnd() * 5000) });
    p = c;
  }
  return out;
}
const B = bars();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ema-os-'));
const sysFile = path.join(tmp, 'option-system.json');
const useSys = (obj) => { fs.writeFileSync(sysFile, JSON.stringify(obj)); process.env.OPTION_SYSTEM_CONFIG = sysFile; OC.reset(); CFGMOD.reset(); };
process.env.OPTION_SYSTEM_CHANGES_FILE = path.join(tmp, 'changes.jsonl');

console.log('ema-scanner ← option-system layer\n');
{
  delete process.env.OPTION_SYSTEM_CONFIG; OC.reset(); CFGMOD.reset();
  const layered = CFGMOD.load(), plain = CFGMOD.validate(RAW);
  assert.deepStrictEqual(layered, plain);
  ok(true, 'shipped files: the layered config is deep-equal to config/ema-scanner.json alone');
  const L = CFGMOD.optionSystemLayer();
  ok(L.applied.length === 41 && L.differs.length === 0,   /* T83/T84 (2026-10-12): + close_grace_ms → candles.wsCloseGraceMs, + index_strikes_each_side → ws.indexStrikesEachSide */ `${L.applied.length} wired mappings applied, ${L.differs.length} differ from the scanner's own values`);
  ok(JSON.stringify(L.held.map((h) => h.to).sort()) === JSON.stringify(['candles.finalizeLagSec']),
    `held (scanner keeps its own value): ${L.held.map((h) => `${[].concat(h.from).join('+')} ${h.wanted} → kept ${h.to} ${h.kept}`).join('; ')}`);
  ok(JSON.stringify(I.computeAll(B, layered)) === JSON.stringify(I.computeAll(B, plain)), 'indicators on 400 bars are byte-identical with and without the layer');
  const km = OC.keyMap();
  ok(km['ema.fast'].some((c) => c.consumer === 'ema-scanner' && c.status === 'wired') && km['ema.slope_bars'].some((c) => c.consumer === 'ema-scanner' && c.status === 'wired')
    && km['candles.close_grace_ms'].some((c) => c.consumer === 'ema-scanner' && c.status === 'held'),
    'the scanner is registered as consumer: ema.fast and ema.slope_bars WIRED (owner decision 2026-10-09), candles.close_grace_ms HELD');
}

console.log('\nprecedence: option-system wins, and equals the same change made in the scanner file');
{
  const sys = clone(SYS);
  sys.ema.fast = 8; sys.ema.min_gap_atr = 0.2; sys.ema.cross_lookback_bars = 4; sys.indicators.atr = 10; sys.oi.window_min = 20;
  sys.session.entry_start = '09:45'; sys.universe.indices = ['NIFTY', 'BANKNIFTY'];
  useSys(sys);
  const layered = CFGMOD.load();
  const raw = clone(RAW);
  raw.indicators.emaFast = 8; raw.signals.crossMinGapAtr = 0.2; raw.signals.maxBarsSinceCross = 3; raw.indicators.atrPeriod = 10; raw.ivoi.oi.windowMin = 20;
  raw.gates.firstSignalHHMM = '09:45'; raw.live.indices = ['NIFTY', 'BANKNIFTY'];
  const direct = CFGMOD.validate(raw);
  assert.deepStrictEqual(layered, direct);
  ok(layered.indicators.emaFast === 8 && layered.signals.maxBarsSinceCross === 3 && layered._derived.firstSignalMin === 585, 'option-system values override config/ema-scanner.json (EMA 8, lookback 4 → maxBarsSinceCross 3, entry 09:45)');
  ok(true, 'and the layered config is deep-equal to the same change written into config/ema-scanner.json');
  ok(JSON.stringify(I.computeAll(B, layered)) === JSON.stringify(I.computeAll(B, direct)) && JSON.stringify(I.computeAll(B, layered)) !== JSON.stringify(I.computeAll(B, CFGMOD.validate(RAW))),
    'indicators follow the change, byte-identical to the direct edit (and different from the shipped values)');
  ok(CFGMOD.optionSystemLayer().differs.length === 7, `the layer reports what it overrode (${CFGMOD.optionSystemLayer().differs.map((d) => d.to).join(', ')})`);
}

console.log('\nthe held key does not move the scanner; the four keys wired on 2026-10-09 do');
{
  const sys = clone(SYS);
  sys.candles.close_grace_ms = 500;
  useSys(sys);
  /* T83 (owner 2026-10-12): close_grace_ms now also closes the WebSocket-tick candle (candles.wsCloseGraceMs, WIRED);
     the REST door's finalizeLagSec stays HELD at 5 s */
  const raw500 = clone(RAW); raw500.candles.wsCloseGraceMs = 500;
  assert.deepStrictEqual(CFGMOD.load(), CFGMOD.validate(raw500));
  ok(CFGMOD.load().candles.finalizeLagSec === 5 && CFGMOD.load().candles.wsCloseGraceMs === 500, 'close_grace_ms 500 moves only the WebSocket close grace (finalizeLagSec stays 5 s — FINAL-candle safety)');
  const s2 = clone(SYS);
  s2.ema.slope_bars = 5; s2.gates.max_spread_pct = 1; s2.risk.max_open_trades = 2; s2.iv.pctile_too_high = 70;
  useSys(s2);
  const c2 = CFGMOD.load();
  ok(c2.signals.slowSlopeBars === 5 && c2.option.maxSpreadPct === 1 && c2.paper.maxOpen === 2 && c2.ivoi.iv.percentileMax === 70,
    'slope_bars, max_spread_pct, max_open_trades and pctile_too_high now reach the scanner');
  ok(RAW.signals.slowSlopeBars === 3 && RAW.ivoi.iv.percentileMax === 80 && RAW.option.maxSpreadPct === 2.5 && RAW.paper.maxOpen === 3,
    'config/ema-scanner.json carries the same four owner values, so tools that validate it alone match the live config');
}

console.log('\nfail loudly');
{
  const sys = clone(SYS); sys.ema.fats = 9;
  useSys(sys);
  let msg = ''; try { CFGMOD.load(); } catch (e) { msg = e.message; }
  ok(/option-system layer refused/.test(msg) && /ema\.fats: unknown key/.test(msg) && msg.includes(sysFile), 'a broken option-system file stops the scanner with the file and the key named');
  const s2 = clone(SYS); s2.candles.main_tf = 4; s2.candles.fast_tf = 3; s2.candles.confirm_tf = 15;
  useSys(s2);
  msg = ''; try { CFGMOD.load(); } catch (e) { msg = e.message; }
  ok(/main_tf: 4 min does not divide/.test(msg), 'a value the scanner cannot use is refused before it reaches the scanner');
}

console.log('\na saved change drops the scanner cache');
{
  useSys(clone(SYS));
  const a = CFGMOD.load();
  ok(CFGMOD.load() === a, 'cached between loads');
  OC.set('ema.slow', 20, 'test');
  const b = CFGMOD.load();
  ok(b !== a && b.indicators.emaSlow === 20, 'after OC.set the next load() sees the new value (the running scanner keeps its mounted config until restart)');
}

delete process.env.OPTION_SYSTEM_CONFIG; delete process.env.OPTION_SYSTEM_CHANGES_FILE; OC.reset(); CFGMOD.reset();
console.log(`\n${n} assertions passed`);
