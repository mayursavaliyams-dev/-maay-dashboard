'use strict';
/** @test:unit @test:integration @test:regression @test:performance
 * @test:memory-leak @test:failure @test:rollback-validation
 * All storage isolated; no network or live inbox.
 */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { create, KIND } = require('../stock-paper-alerts'), { Alerts } = require('../alerts');
const ui = require('../public/js/stock-paper');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-paper-alerts-'));
const day = '2026-10-20', close = Date.parse(day + 'T10:00:00+05:30');
let clock = close + 5000, reads = 0, sends = 0, timers = 0, clears = 0, checks = 0;
const check = (value, label) => { assert.ok(value, label); checks++; };
const inbox = new Alerts({ inboxFile: path.join(dir, 'inbox.json'), now: () => clock });
const send = inbox.send.bind(inbox);
inbox.send = async x => { sends++; return send(x); };
function signal(symbol = 'AAA', direction = 'UP', slot = close) {
  return { ok: true, info: 'INFO_ONLY', symbol, tfMin: 3, status: 'WAIT', instrumentKind: symbol === 'NIFTY' ? 'INDEX' : 'STOCK',
    asOf: new Date(clock).toISOString(), lastClosedAt: new Date(slot).toISOString(),
    supertrendEma: { version: 'supertrend-ema-v1', length: 10, factor: 2, emaFast: 9, emaSlow: 21, status: 'SIGNAL',
      signalId: `${symbol}:${day}:${slot - 180000}:${direction}`, direction, studySide: direction === 'UP' ? 'CALL' : 'PUT',
      score: 10, close: 101, cancelLevel: 100, checks: { supertrend: true, emaOrder: true, closeBeyondEma9: true, emaSlopes: true, noChase: true } } };
}
let observation = s => signal(s);
const base = { now: () => clock, calendar: { yearCovered: () => true, isTradingDay: () => true },
  file: path.join(dir, 'state.json'), inbox,
  market: { universe: () => ({ ok: true, symbols: ['AAA'] }) },
  movement: { indices: () => [], read: s => { reads++; return observation(s); } },
  setInterval: () => { timers++; return { unref() {} }; }, clearInterval: () => { clears++; } };
async function fresh(overrides = {}) { const engine = create({ ...base, ...overrides }); await engine.tick(); return engine; }
(async () => {
  let e = await fresh();
  check(sends === 1 && e.status().rows.length === 1, 'new match sends even when legacy one-side is WAIT');
  check(e.status().rows[0].kind === KIND && /CALL અભ્યાસ/.test(e.status().rows[0].title), 'stock alert is labeled study only');
  const begin = performance.now();
  for (let i = 0; i < 1000; i++) await e.tick();
  check(sends === 1 && reads === 1, 'repeated scans do not recompute finalized valid candle or resend');
  check(performance.now() - begin < 4000, '1000 cached cycles bounded runtime');
  e = await fresh();
  check(sends === 1 && e.status().rows[0].seenCount === 1, 'restart preserves dedup without refreshing old inbox timestamp');
  fs.writeFileSync(base.file, JSON.stringify({ day, ids: {} }));
  e = await fresh();
  check(sends === 1, 'crash between inbox write and ledger write reconciles from inbox');
  clock += 180000;
  observation = s => signal(s, 'DOWN', close + 180000);
  e = await fresh();
  check(sends === 2 && /PUT અભ્યાસ/.test(e.status().rows[0].title), 'opposite new candle sends new event');
  const baseline = sends;
  for (const mutate of [
    r => { r.supertrendEma = null; },
    r => { r.supertrendEma.status = 'ALIGNED'; },
    r => { r.supertrendEma.status = 'WAIT'; },
    r => { r.supertrendEma.checks.noChase = false; },
    r => { r.supertrendEma.signalId = 'wrong'; },
    r => { r.supertrendEma.studySide = 'CALL'; },
    r => { r.lastClosedAt = new Date(close).toISOString(); },
    r => { r.asOf = new Date(clock - 31000).toISOString(); },
    r => { r.asOf = new Date(clock + 1).toISOString(); },
    r => { r.supertrendEma.cancelLevel = NaN; },
    r => { r.status = 'UNAVAILABLE'; },
    r => { r.symbol = 'OTHER'; }
  ]) {
    observation = s => { const r = signal(s, 'DOWN', close + 180000); mutate(r); return r; };
    await fresh({ file: path.join(dir, 'invalid.json'), inbox: { inbox: () => ({ ok: true, rows: [] }), send: async () => { sends++; return { delivered: true }; } } });
    check(sends === baseline, 'invalid/stale/ongoing result never sends');
  }
  observation = s => signal(s, 'UP', close + 180000);
  e = await fresh({ movement: { indices: () => ['NIFTY'], read: observation } });
  check(e.status().rows.some(r => /NIFTY/.test(r.title) && /ઉપરની દિશા/.test(r.title) && !/CALL/.test(r.title)), 'index alert is price direction only');
  e = await fresh({ movement: { indices: () => ['NIFTY'], read: s => { if (s === 'AAA') throw Error('fixture failure'); return observation(s); } } });
  check(e.status().readErrors === 1 && e.status().ready === 1, 'one bad symbol does not starve the rest of the universe');
  let fail = true, delivered = 0;
  const retryInbox = { inbox: () => ({ ok: true, rows: [] }), send: async () => { delivered++; return { delivered: !fail }; } };
  e = await fresh({ file: path.join(dir, 'retry.json'), inbox: retryInbox });
  check(e.status().error === 'ALERT_DELIVERY_FAILED' && !fs.existsSync(path.join(dir, 'retry.json')), 'failed delivery does not consume event');
  fail = false; await e.tick();
  check(delivered === 2 && e.status().error === null, 'failed delivery retries successfully');
  fs.writeFileSync(path.join(dir, 'bad.json'), '{bad');
  e = await fresh({ file: path.join(dir, 'bad.json'), inbox: retryInbox });
  check(!!e.status().error && delivered === 2, 'corrupt persisted state fails closed');
  e = await fresh({ calendar: { yearCovered: () => true, isTradingDay: () => false } });
  check(e.status().lastScanAt === null, 'holiday does not scan');
  {
    const savedClock = clock, specialOpen = Date.parse(day + 'T14:20:00+05:30');
    clock = specialOpen + 21 * 60000 + 5000;
    let observed = 0;
    const movement = {indices:()=>[],read:()=>{observed++;return null;}};
    e = await fresh({movement,calendar:{yearCovered:()=>true,sessionAt:()=>({yearCovered:true,special:true,openMin:860,closeMin:915})}});
    check(observed===0&&!e.status().marketOpen,'missing verified special timing/source cannot scan match alerts');
    const calendar = {yearCovered:(_,options)=>options?.segment==='NSE_CASH',sessionAt:(_,options)=>({calendarKnown:options.segment==='NSE_CASH',yearCovered:true,timingsKnown:true,tradingDay:true,special:true,openMin:860,closeMin:915,source:'https://example.invalid/verified-cash-session'})};
    clock--;
    e=await fresh({movement,calendar});check(observed===0,'special match alerts wait for seven completed candles plus grace');
    clock++;await e.tick();check(observed===1&&e.status().marketOpen,'verified cash session allows INFO_ONLY checking at14:41:05');
    clock=Date.parse(day+'T15:15:00+05:30');await e.tick();check(observed===1&&!e.status().marketOpen,'special match alerts preserve cash15:15 close');
    clock=savedClock;
  }
  const current = clock; clock = Date.parse(day + 'T15:30:00+05:30');
  e = await fresh(); check(e.status().lastScanAt === null, 'closed session does not scan'); clock = current;
  const beforeStop = reads;
  e = create(base); e.stop(); await e.tick();
  check(reads === beforeStop, 'rollback/stop prevents all work');
  e.start(); e.start(); e.stop(); e.stop();
  await new Promise(resolve => setImmediate(resolve));
  check(timers === 1 && clears === 1, 'one timer, idempotent start and complete stop cleanup');
  let release;
  e = create({ ...base, defer: () => new Promise(r => { release = r; }) });
  const pending = e.tick(); await e.tick(); e.stop(); release(); await pending;
  check(reads === beforeStop, 'no overlapping scan or post-stop emission');
  const html = ui.matchAlertsHtml({ ok: true, running: true, ready: 1, universe: 2, rows: [{ at: clock, title: '<script>bad</script>', body: '<img onerror=x>' }] });
  check(!html.includes('<script>') && !html.includes('<img '), 'alert UI escapes all persisted content');
  check(ui.matchAlertsHtml(null).includes('Server update'), 'old backend explicitly pending');
  check(ui.matchAlertsHtml({ ok: true, running: true, rows: [] }).includes('હજુ કોઈ saved match alert નથી'), 'empty is not claimed as no market opportunities');
  console.log(`stock-paper-alerts: ${checks} checks PASS`);
})().catch(e => { console.error(e); process.exitCode = 1; });
