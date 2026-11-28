'use strict';
// Strategy matrix: run several strategies + combos on the same store and compare by market type.
// node strategies.js --data <store> --from D --to D --out <dir> [--part k/n] [--summary-only]
// Stock / futures result = underlying trend trade (stop 0.5 daily ATR, exit 15:15, cost 0.06 %).
// Option result = ESTIMATE (delta 0.5, theta ≈ premium/(2·days-to-expiry) per day, 1 % round-trip cost),
// premium = PREVIOUS day's NSE bhavcopy close of the ATM contract. Real option P&L needs opt1m recordings.
const fs = require('fs'), path = require('path');
const C = require('./core'); const K = require('../..');
const A = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map(s => { const [k, ...v] = s.trim().split(' '); return [k, v.join(' ') || true]; }));
const DATA = A.data, FROM = A.from, TO = A.to || A.from, OUT = A.out || 'reports/strategies';
const [PK, PN] = (A.part || '1/1').split('/').map(Number);
fs.mkdirSync(path.join(OUT, 'sig'), { recursive: true });
const INDEX = ['NIFTY', 'BANKNIFTY']; // traded as index instruments here
const STRATS = ['EMA 9/21 (5m)', 'EMA + NIFTY side', 'EMA + RVOL ≥ 1.5', 'STARTING', 'STARTING 09:30–10:00', 'STARTING + RVOL ≥ 1.5',
  'RUNNING', 'ORB 15-min', 'ORB + In-Play (RVOL ≥ 1.5)', 'Gap & Go', 'STARTING + EMA aligned', 'ORB → STARTING ≤ 30 min', 'ALERT RULE (09:30–10:00 or RVOL ≥ 1.5)'];
function weekdaysBetween(a, b) { let n = 0; const d = new Date(a + 'T00:00:00Z'); for (; d <= new Date(b + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) { const w = d.getUTCDay(); if (w && w < 6) n++; } return n; }

function compute() {
  const syms = [...C.listSymbols(DATA).filter(s => !INDEX.includes(s)), ...INDEX].filter((s, i) => i % PN === PK - 1);
  const ndays = C.listDays(DATA, 'NIFTY'); const days = ndays.filter(d => d >= FROM && d <= TO);
  const bhavCache = {}; const bhav = d => (d in bhavCache) ? bhavCache[d] : (bhavCache[d] = C.loadBhav(DATA, d));
  const out = [];
  for (const sym of syms) {
    const sd = C.listDays(DATA, sym);
    for (const day of days) {
      const k = sd.indexOf(day); if (k < 21) continue;
      const bars = C.loadBars(DATA, sym, day); if (!bars || bars.length < 300) continue;
      const prior = sd.slice(k - 20, k).map(d => C.loadBars(DATA, sym, d)).filter(b => b && b.length);
      const priorDaily = sd.slice(Math.max(0, k - 31), k).map(d => C.loadBars(DATA, sym, d)).filter(b => b && b.length).map(C.dailyBar);
      if (prior.length < 14 || priorDaily.length < 15) continue;
      const prevC = priorDaily[priorDaily.length - 1].c;
      const { ctx, ev } = C.replay(sym, day, bars, prior, priorDaily); const atr = ctx.atr; if (!atr) continue;
      const nb = C.loadBars(DATA, 'NIFTY', day); if (!nb || !nb.length) continue; const nOpen = nb[0].o;
      const niftyAt = t => { let c = null; for (const b of nb) { if (b.t + 60000 <= t) c = b.c; else break; } return c; };
      const rvAt = i => K.relVolume(bars.slice(0, i + 1), prior);
      // 5-min EMA 9/21, continuous over the prior 20 days, closed bars only
      const e9 = new K.Ema(9), e21 = new K.Ema(21);
      for (const p of prior) for (const b of K.aggregate(p, 5)) { e9.update(b.c); e21.update(b.c); }
      const b5 = K.aggregate(bars, 5); const emaSig = []; const emaState = []; // emaState[j] = sign(e9-e21) after 5m bar j
      for (let j = 0; j < b5.length; j++) {
        const p9 = e9.value, p21 = e21.value; e9.update(b5[j].c); e21.update(b5[j].c);
        const end = b5[j].t + 300000; const hm = K.istHHMM(end); const i = bars.findIndex(b => b.t === end - 60000);
        emaState.push({ end, s: Math.sign(e9.value - e21.value) });
        if (i < 0 || hm < 930 || hm > 1445 || p9 === null) continue;
        if (p9 <= p21 && e9.value > e21.value) emaSig.push({ i, dir: 1, t: end });
        if (p9 >= p21 && e9.value < e21.value) emaSig.push({ i, dir: -1, t: end });
      }
      const emaAligned = (t, dir) => { let s = 0; for (const x of emaState) { if (x.end <= t) s = x.s; else break; } return s === dir; };
      const sig = []; const add = (strat, i, dir, t) => sig.push({ strat, i, dir, t });
      for (const x of emaSig) {
        add(0, x.i, x.dir, x.t);
        const nc = niftyAt(x.t); if (nc && (nc > nOpen) === (x.dir > 0)) add(1, x.i, x.dir, x.t);
        if ((rvAt(x.i) || 0) >= 1.5) add(2, x.i, x.dir, x.t);
      }
      const starts = [];
      for (const e of ev) {
        const t = e.alertT, hm = K.istHHMM(t);
        if (e.state === 'STARTING') {
          starts.push(e); add(3, e.i, e.dir, t);
          if (hm < 1000) add(4, e.i, e.dir, t);
          if ((e.rv || 0) >= 1.5) add(5, e.i, e.dir, t);
          if (emaAligned(t, e.dir)) add(10, e.i, e.dir, t);
          if (hm < 1000 || (e.rv || 0) >= 1.5) add(12, e.i, e.dir, t);
        }
        if (e.state === 'RUNNING') add(6, e.i, e.dir, t);
      }
      // ORB 15 (09:15–09:29), first break 09:30–11:00, one per side
      const or = bars.filter(b => K.istHHMM(b.t) < 930); const orH = Math.max(...or.map(b => b.h)), orL = Math.min(...or.map(b => b.l));
      const inPlay = (K.relVolume(or, prior) || 0) >= 1.5; const done = {}; const orb = [];
      for (let i = 0; i < bars.length; i++) { const hm = K.istHHMM(bars[i].t); if (hm < 930 || hm >= 1100) continue;
        const dir = bars[i].c > orH ? 1 : bars[i].c < orL ? -1 : 0; if (!dir || done[dir]) continue; done[dir] = 1;
        const t = bars[i].t + 60000; orb.push({ i, dir, t }); add(7, i, dir, t); if (inPlay) add(8, i, dir, t); }
      for (const o of orb) { const s = starts.find(e => e.dir === o.dir && e.alertT >= o.t && e.alertT <= o.t + 1800000); if (s) add(11, s.i, s.dir, s.alertT); }
      // Gap & Go: gap ≥ 0.5 ATR, at 09:30 price still beyond the open in gap direction
      const gap = (bars[0].o - prevC) / atr; const i930 = bars.findIndex(b => K.istHHMM(b.t) === 929);
      if (Math.abs(gap) >= 0.5 && i930 > 0) { const dir = Math.sign(gap); if (dir * (bars[i930].c - bars[0].o) > 0) add(9, i930, dir, bars[i930].t + 60000); }
      // outcomes + option estimate
      const nClose = nb[nb.length - 1].c; const n10 = niftyAt(Date.parse(day + 'T04:30:00Z'));
      const regime = { niftyDay: pct(nClose, nOpen) >= 0.5 ? 'UP' : pct(nClose, nOpen) <= -0.5 ? 'DOWN' : 'FLAT',
        nifty10: n10 ? (pct(n10, nOpen) >= 0.2 ? 'UP' : pct(n10, nOpen) <= -0.2 ? 'DOWN' : 'FLAT') : null };
      const pb = bhav(sd[k - 1]); const bt = bhav(day);
      const und = INDEX.includes(sym) ? sym : sym;
      let ex = null; const fb = bt && bt.fut[und]; if (fb) ex = Object.keys(fb).filter(e => e >= day).sort()[0];
      const dte = ex ? weekdaysBetween(day, ex) : null;
      const chain = ex && pb && pb.opt[und] ? (pb.opt[und][ex] || []) : [];
      for (const s of sig) {
        const o = C.outcome(bars, s.i, s.dir, atr); if (!o) continue;
        let optEst = null;
        if (chain.length && dte) {
          const strikes = [...new Set(chain.map(r => r.strike))]; const atm = strikes.reduce((a, b) => Math.abs(b - o.entry) < Math.abs(a - o.entry) ? b : a);
          const r = chain.find(x => x.strike === atm && x.type === (s.dir > 0 ? 'CE' : 'PE'));
          if (r && r.close > 0) { const f = (o.exitT - o.entryT) / 60000 / 375; optEst = 100 * (0.5 * s.dir * (o.exit - o.entry) - r.close * f / (2 * dte)) / r.close - 1; }
        }
        out.push({ sym, day, idx: INDEX.includes(sym), strat: s.strat, dir: s.dir, hm: K.istHHMM(s.t), trendR: o.trendR, closeATR: o.closeATR,
          optEst, expiryWeek: dte !== null && dte <= 3, withNifty: (() => { const c = niftyAt(s.t); return c ? (c > nOpen) === (s.dir > 0) : null; })(), ...regime });
      }
    }
    console.error('done', sym);
  }
  fs.writeFileSync(path.join(OUT, 'sig', `part${PK}of${PN}.json`), JSON.stringify(out));
}
function pct(a, b) { return 100 * (a / b - 1); }
const pf = r => { const g = r.filter(v => v > 0).reduce((a, b) => a + b, 0), l = -r.filter(v => v < 0).reduce((a, b) => a + b, 0); return l ? Math.round(100 * g / l) / 100 : null; };
const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Math.round(10 * s[s.length >> 1]) / 10; };
function summarize() {
  const all = fs.readdirSync(path.join(OUT, 'sig')).flatMap(f => JSON.parse(fs.readFileSync(path.join(OUT, 'sig', f), 'utf8')));
  const days = [...new Set(all.map(x => x.day))].sort(); const half = days[days.length >> 1];
  const cell = L => L.length ? `${pf(L.map(x => x.trendR))} (${L.length})` : '—';
  const L = [`# Strategy matrix ${FROM} → ${TO} (${days.length} days)`, '',
    'Stock/futures: PF of the underlying trend trade (stop 0.5 daily ATR, exit 15:15, cost 0.06 %). PF (n).',
    'Option: ESTIMATE — median % return and win % of the ATM option (delta 0.5, theta, 1 % cost, premium = previous-day NSE close).',
    '"NIFTY day" is known only at the close (hindsight, for learning). "NIFTY by 10:00" is known at 10:00 (usable).', '',
    '## 1. Overall', '| Strategy | Stocks PF (n) | 1st / 2nd half | Stocks win % | Stock option est. median % | win % | Index PF (n) | Index option est. median % |', '|---|---|---|---|---|---|---|---|'];
  const res = {};
  STRATS.forEach((name, s) => {
    const st = all.filter(x => x.strat === s && !x.idx), ix = all.filter(x => x.strat === s && x.idx);
    const so = st.filter(x => x.optEst !== null).map(x => x.optEst), io = ix.filter(x => x.optEst !== null).map(x => x.optEst);
    res[name] = { n: st.length, pf: pf(st.map(x => x.trendR)), idxN: ix.length, idxPf: pf(ix.map(x => x.trendR)) };
    L.push(`| ${name} | ${cell(st)} | ${pf(st.filter(x => x.day < half).map(x => x.trendR))} / ${pf(st.filter(x => x.day >= half).map(x => x.trendR))} | ${st.length ? Math.round(1000 * st.filter(x => x.closeATR > 0).length / st.length) / 10 : '—'} | ${med(so)} | ${so.length ? Math.round(1000 * so.filter(v => v > 0).length / so.length) / 10 : '—'} | ${cell(ix)} | ${med(io)} |`);
  });
  const mat = (title, key, vals) => { L.push('', title, '| Strategy (stocks) | ' + vals.join(' | ') + ' |', '|---|' + vals.map(() => '---|').join(''));
    STRATS.forEach((name, s) => L.push(`| ${name} | ` + vals.map(v => cell(all.filter(x => x.strat === s && !x.idx && key(x) === v))).join(' | ') + ' |')); };
  mat('## 2. By NIFTY day (hindsight)', x => x.niftyDay, ['UP', 'DOWN', 'FLAT']);
  mat('## 3. By NIFTY at 10:00 (usable live)', x => x.nifty10, ['UP', 'DOWN', 'FLAT']);
  mat('## 4. Signal side vs NIFTY at signal time', x => x.withNifty === null ? null : x.withNifty ? 'WITH' : 'AGAINST', ['WITH', 'AGAINST']);
  mat('## 5. Expiry week (≤ 3 trading days to stock expiry) vs normal', x => x.expiryWeek ? 'EXPIRY WEEK' : 'NORMAL', ['EXPIRY WEEK', 'NORMAL']);
  mat('## 6. Time of signal', x => x.hm < 1000 ? '09:30–10:00' : x.hm < 1200 ? '10:00–12:00' : x.hm < 1330 ? '12:00–13:30' : '13:30–15:15', ['09:30–10:00', '10:00–12:00', '12:00–13:30', '13:30–15:15']);
  L.push('', `Days: ${days.join(', ')}`, `NIFTY day counts: UP ${new Set(all.filter(x => x.niftyDay === 'UP').map(x => x.day)).size} · DOWN ${new Set(all.filter(x => x.niftyDay === 'DOWN').map(x => x.day)).size} · FLAT ${new Set(all.filter(x => x.niftyDay === 'FLAT').map(x => x.day)).size}`);
  fs.writeFileSync(path.join(OUT, 'STRATEGY-MATRIX.md'), L.join('\n') + '\n'); fs.writeFileSync(path.join(OUT, 'STRATEGY-MATRIX.json'), JSON.stringify(res, null, 1));
}
if (!A['summary-only']) compute();
if (PN === 1 || A['summary-only']) summarize();
