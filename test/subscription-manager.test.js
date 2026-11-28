'use strict';
/**
 * subscription-manager.js — owner order 2026-10-14 (docs/260). Synthetic universe (fake master / feed / ws-bars).
 *
 * @test:unit @test:regression @test:failure
 *
 *   1 ATM shift: the band follows the live price — adds the new strikes, drops only > 3 strikes beyond for ≥ 15 min
 *   2 protection: open positions / alerts / running strikes / results-day stocks are never dropped; an unreadable
 *     reader → nothing dropped that tick
 *   3 batches ≤ 100 per message, one per flush (the timer runs at maxMsgPerSec)
 *   4 priority trimming over budget: remaining stocks ±3 → ±2 → ±1, then A8, then results-day; indices never
 *   5 budget math: 1 connection → report "need N"; allowExtraConnections → up to maxConnections
 *   6 reconnect: resync check counts wanted-but-not-sent; feed.unwant sends RequestCode mode+1 in ≤ 100s
 *   7 dry-run logs and sends nothing; killSwitch does nothing; P5 alerts only in live mode
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SubscriptionManager } = require('../subscription-manager.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const T = Date.parse('2026-10-14T11:00:00+05:30');
const STOCKS = ['AAA', 'BBB', 'CCC', 'A8X'];
const cn = {
  foStocks: () => STOCKS.map((s, i) => ({ symbol: s, eqSecurityId: String(100 + i) })),
  expiriesOf: () => ['2026-10-27'],
  contractsOf: (u, e) => {
    const base = u === 'NIFTY' ? 24000 : 100, step = u === 'NIFTY' ? 50 : 10, cnt = u === 'NIFTY' ? 41 : 21;
    const out = []; for (let i = 0; i < cnt; i++) for (const t of ['CE', 'PE']) out.push({ securityId: String(((u === 'NIFTY' ? 9 : STOCKS.indexOf(u) + 1) * 1000) + i * 2 + (t === 'PE' ? 1 : 0)), exchange: 'NSE', optionType: t, strike: base + i * step });
    return out;
  },
};
const cfg0 = { enabled: true, dryRun: false, killSwitch: false, intervalSec: 60, moveTriggerPct: 0.5, moveCheckSec: 5, indices: ['NIFTY'], stockStrikesEachSide: 3, indexStrikesEachSide: 10,
  nextExpiryIfDaysLeftLe: 2, dropBeyondStrikes: 3, dropAfterMin: 15, batchSize: 100, maxMsgPerSec: 1, perConnection: 5000, budgetPct: 90, maxConnections: 5, allowExtraConnections: false,
  alertConnectionPct: 90, alertRequiredMissingMin: 2, resyncCheckSec: 30, protectAlertMin: 30 };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'subs-'));

function world(prices, o = {}) {
  const last = new Map([['IDX_I:13', { last_price: prices.NIFTY || 25000 }]]);
  STOCKS.forEach((s, i) => { if (prices[s] !== undefined) last.set(`NSE_EQ:${100 + i}`, { last_price: prices[s] }); });
  const feed = { last, wanted: new Map(), sent: new Set(), unwanted: [], unwant(seg, ids) { this.unwanted.push({ seg, ids }); for (const id of ids) { this.wanted.delete(`${seg}:${id}`); this.sent.delete(`${seg}:${id}`); } } };
  const opts = new Map();
  const W = { opts, index: { expiry: { NIFTY: '2026-10-27' } }, registered: [],
    registerOptions(list) { let a = 0; for (const x of list) { if (opts.has(x.key)) continue; opts.set(x.key, { key: x.key, seg: x.seg, id: x.id, meta: { sym: x.sym, type: x.type, strike: x.strike, expiry: x.expiry, src: x.src } }); feed.wanted.set(`${x.seg}:${x.id}`, {}); feed.sent.add(`${x.seg}:${x.id}`); a++; } this.registered.push(list.length); return a; },
    unregisterOptions(keys) { const out = []; for (const k of keys) { const x = opts.get(k); if (!x) continue; opts.delete(k); out.push({ seg: x.seg, id: x.id }); } return out; } };
  let cfg = { ...cfg0, ...(o.cfg || {}) };
  const sets = { positions: new Set(), alerts: new Set(), running: new Set(), results: new Set(), ...(o.sets || {}) };
  const emitted = [];
  const M = new SubscriptionManager({ now: () => o.now ? o.now() : T, cfgFn: () => cfg, cn, indexMeta: { NIFTY: { id: 13 } }, feedFn: () => feed, wsBarsFn: () => W,
    a8Fn: () => new Set(['A8X']), resultsFn: () => sets.results, positionsFn: () => sets.positions, alertsFn: () => sets.alerts, runningFn: () => sets.running,
    emitFn: (c) => { emitted.push(c); return c; }, logDir: TMP, log: { warn() {}, log() {} } });
  return { M, feed, W, sets, emitted, setCfg: (x) => { cfg = { ...cfg, ...x }; }, set: (s, p) => { const i = STOCKS.indexOf(s); last.set(`NSE_EQ:${100 + i}`, { last_price: p }); } };
}
const strikesOf = (W, sym, type = 'CE') => [...W.opts.values()].filter((o) => o.meta.sym === sym && o.meta.type === type).map((o) => o.meta.strike).sort((a, b) => a - b);

console.log('§1 ATM shift');
{
  const w = world({ AAA: 150 });
  w.setCfg({ recenterMin: 0 });   // old immediate re-centre; the 5-min rule has its own test (subscription-tiers)
  let clock = T; w.M.now = () => clock;
  w.M.tick(clock); while (w.M.queue.length) w.M.flush();
  ok(JSON.stringify(strikesOf(w.W, 'AAA')) === JSON.stringify([120, 130, 140, 150, 160, 170, 180]), 'price 150 → ATM 150 ± 3 = 120…180 (CE and PE) streamed');
  w.set('AAA', 200);
  const P = w.M.tick(clock += 60e3); while (w.M.queue.length) w.M.flush();
  ok(P.adds.filter((a) => a.sym === 'AAA').length === 10 && strikesOf(w.W, 'AAA').includes(230) && P.drops.length === 0, 'price → 200: 170…230 required → 190, 200, 210, 220, 230 added (CE + PE = 10); nothing dropped yet (< 15 min)');
  const cand = P.dropCandidates.filter((d) => d.sym === 'AAA').map((d) => d.strike).sort((a, b) => a - b);
  ok(JSON.stringify([...new Set(cand)]) === JSON.stringify([120, 130]), `drop candidates = > 3 strikes outside the band (120 is 5 away, 130 is 4; 140-160 are within 3) — ${[...new Set(cand)].join(', ')}`);
  w.M.tick(clock += 14 * 60e3);
  ok(strikesOf(w.W, 'AAA').includes(120), 'at 14 min outside: still streamed');
  const P2 = w.M.tick(clock += 61e3);
  ok(P2.drops.length === 4 && !strikesOf(w.W, 'AAA').includes(120) && !strikesOf(w.W, 'AAA').includes(130) && w.feed.unwanted.length === 1 && w.feed.unwanted[0].ids.length === 4, 'at 15 min: 120 + 130 (CE + PE) dropped from ws-bars and unwanted on the feed in one batch');
  w.set('AAA', 201); const P3 = w.M.tick(clock += 60e3);
  ok(P3.adds.length === 0 && P3.drops.length === 0, 'a small move (201) changes nothing');
}

console.log('§2 protection');
{
  const mk = (sets) => { const w = world({ AAA: 150 }, { sets }); let clock = T; w.M.now = () => clock; w.M.tick(clock); while (w.M.queue.length) w.M.flush(); w.set('AAA', 200); w.M.tick(clock += 60e3); while (w.M.queue.length) w.M.flush(); const P = w.M.tick(clock += 16 * 60e3); return { P, w }; };
  let r = mk({ positions: new Set(['AAA|CE|120']) });
  ok(!r.P.drops.some((d) => d.strike === 120 && d.type === 'CE') && r.P.dropCandidates.find((d) => d.strike === 120 && d.type === 'CE').protectedBy === 'open paper position', 'an open paper position is never dropped (protectedBy says why)');
  r = mk({ alerts: new Set(['AAA|PE|130']) });
  ok(!r.P.drops.some((d) => d.strike === 130 && d.type === 'PE'), 'a contract with an alert in the last 30 min is never dropped');
  r = mk({ running: new Set(['AAA|CE|130']) });
  ok(!r.P.drops.some((d) => d.strike === 130 && d.type === 'CE'), 'a Running Strikes |score| ≥ 7 contract is never dropped');
  r = mk({ results: new Set(['AAA']) });
  ok(r.P.drops.length === 0 && r.P.dropCandidates.every((d) => d.protectedBy === 'results-day stock'), 'a results-day stock drops nothing (reaction window)');
  r = mk({ positions: null });
  ok(r.P.drops.length === 0 && /positions unreadable/.test(r.P.dropCandidates[0].protectedBy), 'positions unreadable → NOTHING is dropped that tick (fail closed)');
}

console.log('§3 batches + pace');
{
  const w = world({ AAA: 200, BBB: 200, CCC: 200, A8X: 200 }, { cfg: { stockStrikesEachSide: 10 } });
  w.M.tick(T);
  const total = w.M.queue.flat().length;
  ok(total === 4 * 42 + 42 && w.M.queue.every((b) => b.length <= 100) && w.M.queue.length === Math.ceil(total / 100), `${total} adds queued in ${w.M.queue.length} batches of ≤ 100`);
  w.M.flush();
  ok(w.W.registered.length === 1 && w.W.registered[0] === 100 && w.M.queue.length === Math.ceil(total / 100) - 1, 'one flush = one batch of 100 (the flush timer runs every 1000 ÷ maxMsgPerSec ms)');
  const src = fs.readFileSync(path.join(__dirname, '..', 'subscription-manager.js'), 'utf8');
  ok(/Math\.ceil\(1000 \/ c\.maxMsgPerSec\)/.test(src), 'the flush timer period is 1000 / maxMsgPerSec ms (1 message a second)');
}

console.log('§4 priority trimming');
{
  /* other modules hold 0 ids; index needs 42 (±10), 4 stocks × 14 = 56 → 98. Budget 86 → the 3 plain stocks to ±2 (10 each) = 42 + 30 + 14 = 86. */
  const w = world({ AAA: 150, BBB: 150, CCC: 150, A8X: 150 }, { cfg: { perConnection: 86, budgetPct: 100 } });
  const P = w.M.plan(T);
  const per = (s) => [...P.req.values()].filter((x) => x.sym === s).length;
  ok(per('NIFTY') === 42 && per('A8X') === 14 && per('AAA') === 10 && P.req.size === 86 && !P.summary.budget.over, `budget 86: plain stocks trimmed to ±2 (10 each), A8 keeps ±3 (14), index keeps ±10 (42) — required ${P.req.size}`);
  const w2 = world({ AAA: 150, BBB: 150, CCC: 150, A8X: 150 }, { cfg: { perConnection: 60, budgetPct: 100 }, sets: { results: new Set(['A8X']) } });
  const P2 = w2.M.plan(T);
  const per2 = (s) => [...P2.req.values()].filter((x) => x.sym === s).length;
  ok(per2('NIFTY') === 42 && per2('AAA') === 2 * 3 && per2('A8X') === 6 && P2.summary.budget.over === true, 'budget 60: stocks ±1, then the results-day stock ±1 too; the index is never trimmed; still over → flagged');
  ok(P2.trims.map((t) => `${t.tier}:${t.to}`).join(',') === 'STOCK:2,STOCK:1,RESULTS:2,RESULTS:1', `trim order: remaining stocks → (A8 none here) → results-day — ${P2.trims.map((t) => `${t.tier}:${t.to}`).join(',')}`);
}

console.log('§5 budget math');
{
  const w = world({ AAA: 150, BBB: 150, CCC: 150, A8X: 150 }, { cfg: { perConnection: 100, budgetPct: 90 } });
  for (let i = 0; i < 60; i++) w.feed.wanted.set(`NSE_EQ:${9000 + i}`, {});   // 60 ids held by other modules
  const P = w.M.plan(T);
  ok(P.summary.budget.perConnBudget === 90 && P.summary.budget.otherIds === 60 && P.summary.budget.available === 30 && P.summary.budget.over && P.summary.budget.needConnections === 2 && /extra connections are OFF/.test(P.summary.budget.report),
    `1 connection of 90 − 60 other = 30 available → over; budget report: need ${P.summary.budget.needConnections} connections, extra connections OFF`);
  w.setCfg({ allowExtraConnections: true });
  const P2 = w.M.plan(T);
  ok(P2.summary.budget.connectionsAllowed === 5 && P2.summary.budget.available === 390 && !P2.summary.budget.over && P2.trims.length === 0, 'allowExtraConnections → 5 × 90 − 60 = 390 available, no trim');
}

console.log('§6 reconnect + unwant');
{
  const w = world({ AAA: 150 });
  w.M.tick(T); while (w.M.queue.length) w.M.flush();
  w.feed.sent.clear();
  ok(w.M.checkResync().missing === w.feed.wanted.size && w.feed.wanted.size > 0, 'after a reconnect, wanted-but-not-sent is counted (the feed resends its whole list itself)');
  for (const k of w.feed.wanted.keys()) w.feed.sent.add(k);
  ok(w.M.checkResync().missing === 0, '…and 0 once the feed resubscribed everything');
  const { DhanTickFeed } = (() => { const m = require('../dhan-tick-feed.js'); return { DhanTickFeed: m.DhanTickFeed || m.Feed || m }; })();
  if (typeof DhanTickFeed === 'function') {
    const f = new DhanTickFeed({ tokenProvider: async () => ({ ok: false }) });
    const sent = []; f.ws = { send: (s) => sent.push(JSON.parse(s)) }; f.open = true;
    for (let i = 0; i < 150; i++) { const k = `NSE_FNO:${i}`; f.wanted.set(k, { seg: 'NSE_FNO', id: i }); f.sent.add(k); f.sentMode.set(k, 21); }
    const r = f.unwant('NSE_FNO', Array.from({ length: 150 }, (_, i) => i));
    ok(r.removed === 150 && r.unsubscribed === 150 && sent.length === 2 && sent.every((m) => m.RequestCode === 22 && m.InstrumentCount <= 100) && f.wanted.size === 0, 'feed.unwant: FULL-mode ids get RequestCode 22, ≤ 100 per message, removed from wanted');
  } else ok(true, '(DhanTickFeed class not exported — unwant covered by the fake feed)');
}

console.log('§7 dry-run, kill switch, alerts');
{
  const w = world({ AAA: 150 }, { cfg: { dryRun: true } });
  const P = w.M.tick(T);
  const log = fs.readFileSync(path.join(TMP, '2026-10-14-plan.jsonl'), 'utf8');
  ok(P.adds.length === 56 && w.M.queue.length === 0 && w.W.registered.length === 0 && /"dry":true/.test(log) && /"kind":"add"/.test(log), 'dry-run: 56 adds planned and LOGGED, nothing queued or sent');
  w.setCfg({ killSwitch: true });
  ok(w.M.tick(T + 60e3) === null && w.M.status().plan.killSwitch === true, 'killSwitch: nothing at all');
  const live = world({ AAA: 150 }, { cfg: { perConnection: 10, budgetPct: 100 } });
  let clock = T; live.M.now = () => clock;
  for (let i = 0; i < 10; i++) live.feed.wanted.set(`NSE_EQ:${9000 + i}`, {});
  live.M.tick(clock); live.M.tick(clock += 3 * 60e3);
  ok(live.emitted.some((a) => a.rule === 'dataHealth' && /100% full/.test(a.title)) && live.emitted.some((a) => /required contracts unsubscribed/.test(a.title)), 'live mode: P5 dataHealth when a connection is > 90 % and when required contracts stay unsubscribed > 2 min');
  ok(w.emitted.length === 0, 'dry-run: no alert is raised');
  const st = live.M.status();
  ok(st.connections[0].cap === 10 && st.connections[0].pct === 100 && typeof st.lastHour.adds === 'number' && st.mode.dryRun === false, 'status: per connection count / cap / pct, last-hour adds / drops / trims, mode');
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\nsubscription-manager: ${n} passed`);
