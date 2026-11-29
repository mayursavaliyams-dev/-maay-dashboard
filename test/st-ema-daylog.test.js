'use strict';
/* @test:unit — SuperTrend+EMA day log (Alert Report P1, 30-11): every delivered alert is appended once to
   stock-paper-supertrend-log/<day>.jsonl, and the scorecard reads log + inbox without double counting. Isolated temp dirs. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { create } = require('../stock-paper-alerts'), { Alerts } = require('../alerts');
const S = require('../signal-ledger/sources');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ok ' + n + '  ' + m); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ema-log-'));
const day = '2026-10-20', close = Date.parse(day + 'T10:00:00+05:30');
let clock = close + 5000, slot = close, dirn = 'UP';
const inbox = new Alerts({ inboxFile: path.join(dir, 'alerts-inbox.json'), now: () => clock });
function signal(symbol) {
  return { ok: true, info: 'INFO_ONLY', symbol, tfMin: 3, status: 'WAIT', instrumentKind: 'STOCK', asOf: new Date(clock).toISOString(), lastClosedAt: new Date(slot).toISOString(),
    supertrendEma: { version: 'supertrend-ema-v1', length: 10, factor: 2, emaFast: 9, emaSlow: 21, status: 'SIGNAL', signalId: `${symbol}:${day}:${slot - 180000}:${dirn}`, direction: dirn,
      studySide: dirn === 'UP' ? 'CALL' : 'PUT', score: 7, close: 101, cancelLevel: 100, checks: { supertrend: true, emaOrder: true, closeBeyondEma9: true, emaSlopes: true, noChase: true } } };
}
const e = create({ now: () => clock, calendar: { yearCovered: () => true, isTradingDay: () => true }, file: path.join(dir, 'stock-paper-supertrend-alerts.json'), inbox,
  market: { universe: () => ({ ok: true, symbols: ['AAA', 'BBB'] }) }, movement: { indices: () => [], read: signal }, setInterval: () => ({ unref() {} }), clearInterval: () => {} });
const logFile = path.join(dir, 'stock-paper-supertrend-log', day + '.jsonl');
const lines = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []);
(async () => {
  await e.tick();
  ok(lines().length === 2, 'two delivered alerts → two day-log lines');
  const l = lines()[0];
  ok(l.id.startsWith('stock-paper-supertrend-ema:') && l.dir === 1 && l.score === 7 && Number.isFinite(Date.parse(l.at)), 'line holds id, side, score and time');
  await e.tick(); await e.tick();
  ok(lines().length === 2, 'repeat scans of the same candle add nothing');
  slot = close + 180000; clock = slot + 5000; dirn = 'DOWN';
  await e.tick();
  ok(lines().length === 4 && lines()[3].dir === -1, 'a new candle signal is appended');
  const rows = S.ADAPTERS.supertrendEma(dir, day);
  ok(rows.length === 4 && rows.every((r) => r.source === 'SUPERTREND+EMA'), 'scorecard reads log + inbox: 4 alerts, none counted twice');
  fs.appendFileSync(logFile, 'not json\n' + JSON.stringify({ id: 'x:BAD', dir: 1, at: 'x' }) + '\n');
  ok(S.ADAPTERS.supertrendEma(dir, day).length === 4, 'broken lines are skipped, not invented');
  fs.writeFileSync(path.join(dir, 'alerts-inbox.json'), JSON.stringify({ items: [] }));
  ok(S.ADAPTERS.supertrendEma(dir, day).length === 4, 'inbox emptied (500 cap) → the day log still has every alert');
  ok(S.heldDays(dir).includes(day), 'the day log counts as a held scorecard day');
  console.log('\n' + n + ' checks');
})().catch((err) => { console.error('FAIL', err.message); process.exit(1); });
