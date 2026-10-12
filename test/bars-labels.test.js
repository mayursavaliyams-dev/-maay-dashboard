'use strict';
/**
 * T78 — every signal path still fed by SAMPLED bars says so in its API output: `bars: 'sampled' | 'ws-trades' | 'official'`.
 * A label only: no rule reads it. Unit test of the alerts-engine labeller + source checks of each labelled response
 * (server.js and the mounts are never booted in the suite).
 *
 *   @test:unit @test:regression
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log('  ✓ ' + m); };
const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

console.log('§1 alerts-engine labelBars (label only)');
{
  const AE = require(path.join(ROOT, 'alerts-engine.js'));
  const C = [
    { sym: 'SENSEX', type: 'CE', strike: 82000, expiry: '2026-10-15', wsFinal: true },
    { sym: 'NIFTY', type: 'PE', strike: 25000, expiry: '2026-10-13', wsFinal: false },
    { sym: 'RELIANCE', type: 'CE', strike: 1400, expiry: '2026-10-27', wsFinal: false },
  ];
  const rows = [
    { rule: 'cand2x', contract: { sym: 'SENSEX', type: 'CE', strike: 82000, expiry: '2026-10-15' } },
    { rule: 'milestone', contract: { sym: 'NIFTY', type: 'PE', strike: 25000, expiry: '2026-10-13' } },
    { rule: 'volBurst', contract: { sym: 'RELIANCE', type: 'CE', strike: 1400, expiry: '2026-10-27' } },
    { rule: 'emaCross', contract: null, subject: 'TCS' },
    { rule: 'squeezeBreakout', subject: 'NIFTY' },
    { rule: 'heavyWriting', subject: 'NIFTY' },
    { rule: 'oiPriceMismatch', subject: 'NIFTY' },
    { rule: 'news', subject: 'X' },
    { rule: 'posPremium', contract: { sym: 'BANKNIFTY', type: 'CE', strike: 56000, expiry: '2026-10-27' } },
  ];
  const before = JSON.stringify(rows.map(({ rule, contract, subject }) => ({ rule, contract, subject })));
  AE.labelBars(rows, C);
  ok(rows[0].bars === 'ws-trades', 'a contract priced on FINAL WebSocket-trade minutes → ws-trades');
  ok(rows[1].bars === 'sampled' && rows[2].bars === 'sampled', 'index contract on opt-candles / stock contract on blast-watch minutes → sampled');
  ok(rows[3].bars === 'official' && rows[4].bars === 'official', 'EMA scanner cards / chart-candle rules → official');
  ok(rows[5].bars === 'sampled', 'writing-flow rules → sampled');
  ok(rows[6].bars === undefined && rows[7].bars === undefined && rows[8].bars === undefined, 'chain-snapshot / news rules and a contract not in the minute set get no label (null on the alert) — never a guess');
  ok(JSON.stringify(rows.map(({ rule, contract, subject }) => ({ rule, contract, subject }))) === before, 'nothing but the label changes');
  const s = src('alerts-engine.js');
  ok(/labelBars\(out, C\);/.test(s) && s.indexOf('labelBars(out, C);') < s.indexOf('/* the flood guard'), 'runRules labels every candidate before the flood guard');
  ok(/bars: c\.bars \|\| null,/.test(s), 'emit() copies the label onto the alert (feed / stream / log rows)');
}

console.log('\n§2 server.js routes fed by _optHL / opt-candles / polled prices');
{
  const s = src('server.js');
  const near = (route, re, span = 9000) => { const i = s.indexOf(route); return i >= 0 && re.test(s.slice(i, i + span)); };
  ok(/const _BARS_WHY_OPT = '/.test(s), 'one shared reason string next to the recorder');
  ok(near("app.get('/api/opt-at-low', ", /bars: 'sampled', barsWhy: _BARS_WHY_OPT/), '/api/opt-at-low → sampled');
  ok(near("app.get('/api/opt-at-low/verify'", /bars: 'sampled'/) && near("app.get('/api/opt-at-low/accuracy'", /bars: 'sampled'/), '/api/opt-at-low/verify and /accuracy → sampled');
  ok(near("app.get('/api/hl-alerts'", /bars: 'sampled'/, 600), '/api/hl-alerts (the registered one) → sampled');
  ok(near("app.get('/api/early-signals'", /bars: 'sampled'/, 4000), '/api/early-signals → sampled');
  ok(near("app.get('/api/strike-chart'", /bars: source === 'broker-history' \? 'official' : 'sampled'/, 6000), '/api/strike-chart → official for broker history, sampled for saved / live-tick candles');
  ok(near("app.get('/api/multiconfirm/", /bars: 'sampled'/, 4000) && near("app.get('/api/signal/:inst", /bars: 'sampled'/, 2000), '/api/multiconfirm/:inst and /api/signal/:inst → sampled');
  ok(/marketClosed: closed, bars: 'sampled'/.test(s), '/api/gamma-blast/v2 → sampled (chain polls)');
  ok(/trendRideEngine\.status\(\), bars: 'sampled'/.test(s) && /buylowEngine\.status\(\), bars: 'sampled'/.test(s), '/api/trend-ride/status and /api/buylow/status → sampled');
  ok(/\.\.\.snap, bars: 'sampled'/.test(s), '/api/market-data/indicators → sampled');
}

console.log('\n§3 modules');
{
  const iv = src('iv-oi-ema.js');
  ok((iv.match(/bars: 'sampled'/g) || []).length === 3, 'iv-oi-ema: table, multiplier board, option panel → sampled');
  ok((src('writing-flow.js').match(/bars: 'sampled'/g) || []).length === 2, 'writing-flow: chart + board → sampled');
  ok(/bars: 'sampled'/.test(src('stock-hl.js')) && /view\(\) \{ return \{ ok: true, bars: 'sampled'/.test(src('blast-watch.js')), 'stock-hl and blast-watch → sampled');
  const m = src('alerts-engine.mount.js');
  /* T132: the scorecard label now comes from the saved file (official / ws-trades), else 'sampled' — both shapes use it */
  ok((m.match(/bars: 'sampled'/g) || []).length === 1, 'alerts-engine prob table → sampled');
  ok(/const bars = j\.bars === 'official' \|\| j\.bars === 'ws-trades' \? j\.bars : 'sampled';/.test(m) && (m.match(/\{ \.\.\.j, bars \}|\{ \.\.\.rest, bars, rowsOmitted/g) || []).length === 2, 'alerts-engine scorecard (both shapes) → the file\'s bars (official / ws-trades), else sampled');
  const e = src('ema-cross.js');
  ok(/const barsOf = \(bar\) => \(bar && bar\.src === 'ws' \? 'ws-trades' : bar && bar\.exact \? 'official' : 'sampled'\);/.test(e), "ema-cross barsOf: ws → ws-trades, exact non-ws → official, else sampled");
  ok((e.match(/bars: barsOf\(bar\)/g) || []).length === 2 && /candleBars: 'sampled'/.test(e), 'ema-cross: raw + stock alerts carry .bars; the page candles say sampled');
  const r = src('chain-arrival-recorder.js');
  ok(/bars: 'ws-trades'/.test(src('ema-scanner/ws-bars.js')) && /sampled/.test(r), 'T79 coverage: ws-bars segmentCoverage ws-trades, opt-candles coverage sampled');
}

console.log(`\nbars-labels: ${n} checks passed`);
