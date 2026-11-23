'use strict';
// Daily one-side learning report + range backtest.
// node run.js --data <store> --from YYYY-MM-DD [--to YYYY-MM-DD] [--out reports/oneside] [--part k/n] [--summary-only]
const fs = require('fs'), path = require('path');
const C = require('./core');
const A = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map(s => { const [k, ...v] = s.trim().split(' '); return [k, v.join(' ') || true]; }));
const DATA = A.data, FROM = A.from, TO = A.to || A.from, OUT = A.out || 'reports/oneside';
if (!DATA || !FROM) { console.error('usage: --data <store> --from YYYY-MM-DD [--to ..] [--out ..] [--part k/n]'); process.exit(2); }
const [PK, PN] = (A.part || '1/1').split('/').map(Number);
fs.mkdirSync(path.join(OUT, 'rows'), { recursive: true });
let rnd = 12345; const rand = () => (rnd = (rnd * 1103515245 + 12345) % 2147483648) / 2147483648; // fixed seed → repeatable

function computeRange() {
  const syms = C.listSymbols(DATA).filter((s, i) => i % PN === PK - 1);
  const niftyDays = C.listDays(DATA, 'NIFTY');
  const allDays = [...new Set([...niftyDays, ...C.listDays(DATA, syms[0] || 'NIFTY')])].sort();
  const days = allDays.filter(d => d >= FROM && d <= TO);
  const news = C.loadNews(DATA, days);
  for (const day of days) {
    const bhav = C.loadBhav(DATA, day);
    const nb = C.loadBars(DATA, 'NIFTY', day); const nOpen = nb && nb.length ? nb[0].o : null; if (!nb) console.error('WARN no NIFTY bars for', day);
    const niftyAt = t => { if (!nb) return null; let c = null; for (const b of nb) { if (b.t + 60000 <= t) c = b.c; else break; } return c; };
    const rows = [], randRows = [];
    for (const sym of syms) {
      const sd = C.listDays(DATA, sym); const k = sd.indexOf(day); if (k < 21) continue;
      const bars = C.loadBars(DATA, sym, day); if (!bars || bars.length < 300) continue;
      const prior = sd.slice(k - 20, k).map(d => C.loadBars(DATA, sym, d)).filter(b => b && b.length);
      const priorDaily = sd.slice(Math.max(0, k - 31), k).map(d => C.loadBars(DATA, sym, d)).filter(b => b && b.length).map(C.dailyBar);
      if (prior.length < 14 || priorDaily.length < 15) continue;
      const prevClose = C.loadBars(DATA, sym, sd[k - 1]); const prevCloseT = prevClose[prevClose.length - 1].t + 60000;
      const { ctx, ev } = C.replay(sym, day, bars, prior, priorDaily); const atr = ctx.atr;
      // option/futures (nearest expiry >= day)
      const futBy = bhav && bhav.fut[sym]; const exps = futBy ? Object.keys(futBy).filter(e => e >= day).sort() : [];
      const ex = exps[0]; const fut = ex ? futBy[ex] : null; const chain = ex && bhav.opt[sym] ? bhav.opt[sym][ex] || [] : [];
      const dc = bars[bars.length - 1].c;
      const verifyPct = fut && fut.under > 0 ? Math.round(10000 * Math.abs(dc / fut.under - 1)) / 100 : null;
      for (let e = 0; e < ev.length; e++) {
        const s = ev[e]; if (s.state !== 'STARTING' && s.state !== 'RUNNING') continue;
        // Each alert is its own trade, entered after ITS bar closes (no look-ahead). runT on a STARTING row is info only.
        let run = null, end = null;
        for (let q = e + 1; q < ev.length; q++) { if (ev[q].state === 'RUNNING' && !run && s.state === 'STARTING') run = ev[q]; if (ev[q].state === 'ENDED') { end = ev[q]; break; } }
        const o = C.outcome(bars, s.i, s.dir, atr); if (!o) continue;
        const strikes = [...new Set(chain.map(r => r.strike))];
        const atm = strikes.length ? strikes.reduce((a, b) => Math.abs(b - o.entry) < Math.abs(a - o.entry) ? b : a) : null;
        const side = s.dir > 0 ? 'CE' : 'PE', opp = s.dir > 0 ? 'PE' : 'CE';
        const op = chain.find(r => r.strike === atm && r.type === side), oo = chain.find(r => r.strike === atm && r.type === opp);
        // optional intraday option price at alert: <data>/opt1m/<day>/<NAME>.json (bars) — bot recording
        let optAtAlert = null;
        if (op) { const f = path.join(DATA, 'opt1m', day, op.name + '.json');
          if (fs.existsSync(f)) { const ob = JSON.parse(fs.readFileSync(f, 'utf8')); const a = ob.find(b => b.t >= s.alertT);
            if (a) { const rest = ob.filter(b => b.t >= a.t); optAtAlert = { price: a.o, high: Math.max(...rest.map(b => b.h)), close: rest[rest.length - 1].c }; } } }
        const nc = niftyAt(s.alertT);
        const nt = C.newsTag(news[sym], s.alertT, prevCloseT);
        rows.push({ kind: s.state, sym, day, dir: s.dir, score: s.score, rv: s.rv, startT: s.alertT, runT: run ? run.confirmedAtTime + 60000 : null,
          endT: end ? end.confirmedAtTime + 60000 : null, endReason: end ? end.reason : null, atr, ...o,
          niftyAgree: (nc && nOpen) ? ((nc > nOpen) === (s.dir > 0)) : null,
          news: nt.tag, newsTitle: nt.item ? nt.item.title : null, newsSource: nt.item ? nt.item.source : null, newsMin: nt.minutes,
          dayChg: C.pct(dc, bars[0].o), verifyPct, expiry: ex || null,
          fut: fut ? { close: fut.close, chg: C.pct(fut.close, fut.prev), oiChg: C.oiPct(fut) } : null, atm,
          opt: op ? { name: op.name, low: op.low, high: op.high, close: op.close, x: op.low > 0 ? Math.round(100 * op.high / op.low) / 100 : null, chg: C.pct(op.close, op.prev), oiChg: C.oiPct(op), vol: op.vol } : null,
          optOpp: oo ? { name: oo.name, chg: C.pct(oo.close, oo.prev), oiChg: C.oiPct(oo) } : null, optAtAlert });
      }
      for (let n = 0; n < 3; n++) { const i = 15 + Math.floor(rand() * (bars.length - 60)); const dir = rand() < 0.5 ? 1 : -1;
        const o = C.outcome(bars, i, dir, atr); if (o) randRows.push({ sym, day, dir, trendR: o.trendR, closeATR: o.closeATR }); }
    }
    const nf = bhav && bhav.fut.NIFTY ? Object.entries(bhav.fut.NIFTY).sort()[0][1] : null;
    fs.writeFileSync(path.join(OUT, 'rows', `${day}.part${PK}of${PN}.json`), JSON.stringify({ day, nifty: nf ? { close: nf.close, chg: C.pct(nf.close, nf.prev) } : null, rows, rand: randRows }));
    console.error('day', day, 'rows', rows.length);
  }
}

// ---------- reports ----------
const pf = r => { const g = r.filter(v => v > 0).reduce((a, b) => a + b, 0), l = -r.filter(v => v < 0).reduce((a, b) => a + b, 0); return l ? Math.round(100 * g / l) / 100 : null; };
const mean = a => a.length ? Math.round(100 * a.reduce((x, y) => x + y, 0) / a.length) / 100 : null;
function stats(L) { const t = L.map(x => x.trendR); return { n: L.length, win: L.length ? Math.round(1000 * L.filter(x => x.closeATR > 0).length / L.length) / 10 : null, avgClose: mean(L.map(x => x.closeATR)), avgBest: mean(L.map(x => x.mfeATR ?? 0)), pf: pf(t) }; }
const hm = t => t ? C.fmtT(t) : '—';
const GROUPS = [
  ['STARTING alert', x => x.kind === 'STARTING'], ['RUNNING alert (entry at RUNNING)', x => x.kind === 'RUNNING'],
  ['STARTING + news before', x => x.kind === 'STARTING' && x.news === 'BEFORE'], ['STARTING + news only after', x => x.kind === 'STARTING' && x.news === 'AFTER'], ['STARTING + no news', x => x.kind === 'STARTING' && x.news === 'NONE'],
  ['RUNNING + news before', x => x.kind === 'RUNNING' && x.news === 'BEFORE'], ['RUNNING + no news', x => x.kind === 'RUNNING' && x.news === 'NONE'],
  ['STARTING + RVOL ≥ 1.5', x => x.kind === 'STARTING' && (x.rv || 0) >= 1.5], ['STARTING 09:30–10:00', x => x.kind === 'STARTING' && C.hhmm(x.startT) < 1000],
  ['STARTING 10:00–12:00', x => x.kind === 'STARTING' && C.hhmm(x.startT) >= 1000 && C.hhmm(x.startT) < 1200],
  ['STARTING 12:00–13:30', x => x.kind === 'STARTING' && C.hhmm(x.startT) >= 1200 && C.hhmm(x.startT) < 1330], ['STARTING 13:30–15:15', x => x.kind === 'STARTING' && C.hhmm(x.startT) >= 1330],
  ['STARTING score ≥ 8', x => x.kind === 'STARTING' && x.score >= 8], ['STARTING with NIFTY side', x => x.kind === 'STARTING' && x.niftyAgree === true], ['STARTING against NIFTY', x => x.kind === 'STARTING' && x.niftyAgree === false],
  ['STARTING UP', x => x.kind === 'STARTING' && x.dir > 0], ['STARTING DOWN', x => x.kind === 'STARTING' && x.dir < 0],
  ['(hindsight) STARTING that later reached RUNNING', x => x.kind === 'STARTING' && x.runT], ['(hindsight) STARTING that never reached RUNNING', x => x.kind === 'STARTING' && !x.runT]];
function groupTable(rows, rand) {
  const L = ['| Group | n | Closed in profit % | Avg at close (ATR) | Avg best move (ATR) | Trend PF |', '|---|---|---|---|---|---|'];
  for (const [g, fn] of GROUPS) { const s = stats(rows.filter(fn)); if (s.n) L.push(`| ${g} | ${s.n} | ${s.win} | ${s.avgClose} | ${s.avgBest} | ${s.pf} |`); }
  const r = { n: rand.length, win: rand.length ? Math.round(1000 * rand.filter(x => x.closeATR > 0).length / rand.length) / 10 : null, pf: pf(rand.map(x => x.trendR)), avgClose: mean(rand.map(x => x.closeATR)) };
  L.push(`| RANDOM (same exits) | ${r.n} | ${r.win} | ${r.avgClose} | — | ${r.pf} |`); return L;
}
function dayReport(day, D) {
  const rows = D.rows.filter(x => x.kind === 'STARTING'), top = [...rows].sort((a, b) => b.mfeATR - a.mfeATR).slice(0, 15);
  const ver = rows.filter(x => x.verifyPct !== null); const maxV = ver.length ? Math.max(...ver.map(x => x.verifyPct)) : null;
  const L = [`# One-Side learning report — ${day}`, '',
    `NIFTY fut: ${D.nifty ? D.nifty.close + ' (' + D.nifty.chg + ' %)' : '—'} · STARTING: ${rows.length} (${new Set(rows.map(x => x.sym)).size} stocks) · RUNNING alerts: ${D.rows.filter(x => x.kind === 'RUNNING').length}`,
    `Verify (store close vs NSE underlying): ${ver.length} rows, max diff ${maxV} % → ${maxV !== null && maxV <= 0.1 ? 'VERIFIED' : 'CHECK'}`,
    `News: BEFORE ${rows.filter(x => x.news === 'BEFORE').length} · AFTER ${rows.filter(x => x.news === 'AFTER').length} · NONE ${rows.filter(x => x.news === 'NONE').length}`,
    'Side = side that would have worked (hindsight, learning only — INFO_ONLY, not advice). Option = current expiry ATM, NSE bhavcopy day OHLC.', '',
    '## A. Top 15 (best move after STARTING)',
    '| Stock | Score | ± | Side | STARTING | RUNNING | News | Stock % | Best (ATR) | Close (ATR) | Fut % | Fut OI % | ATM option | Opt low→high | X | Opt close % | Opt at alert→high | Opp % |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const x of top) {
    const o = x.opt || {}, f = x.fut || {}, a = x.optAtAlert;
    const side = (x.dir > 0 ? 'CALL' : 'PUT') + (x.closeATR > 0 ? ' ✓' : ' ✗');
    const nw = x.news === 'NONE' ? 'NO' : `${x.news} ${x.newsMin}m`;
    L.push(`| ${x.sym} | ${Math.max(1, Math.round(x.score))} | ${x.dir > 0 ? '+' : '−'} | ${side} | ${hm(x.startT)} | ${hm(x.runT)} | ${nw} | ${x.dayChg} | ${x.mfeATR.toFixed(2)} | ${x.closeATR.toFixed(2)} | ${f.chg ?? '—'} | ${f.oiChg ?? '—'} | ${o.name || '—'} | ${o.low ?? '—'}→${o.high ?? '—'} | ${o.x ?? '—'} | ${o.chg ?? '—'} | ${a ? a.price + '→' + a.high : '—'} | ${x.optOpp ? x.optOpp.chg : '—'} |`);
  }
  L.push('', '## B. Groups ("(hindsight)" rows use later information — learning only, not a signal)', ...groupTable(D.rows, D.rand), '', '## C. Failed starts (worst 5)');
  for (const x of [...rows].sort((a, b) => a.closeATR - b.closeATR).slice(0, 5))
    L.push(`- ${x.sym} ${x.dir > 0 ? 'UP' : 'DOWN'} STARTING ${hm(x.startT)}, score ${x.score}, close ${x.closeATR.toFixed(2)} ATR, end: ${x.endReason || '—'}, news: ${x.news}${x.newsTitle ? ' — ' + x.newsTitle.slice(0, 80) : ''}`);
  L.push('', '## D. News detail (alerts with news)');
  for (const x of rows.filter(r => r.news !== 'NONE').slice(0, 20)) L.push(`- ${x.sym} ${hm(x.startT)} ${x.news} ${x.newsMin} min · ${x.newsSource || ''}: ${(x.newsTitle || '').slice(0, 100)} → close ${x.closeATR.toFixed(2)} ATR`);
  return L.join('\n') + '\n';
}
function load(day) {
  const fsx = fs.readdirSync(path.join(OUT, 'rows')).filter(f => f.startsWith(day + '.part'));
  const D = { day, nifty: null, rows: [], rand: [] };
  for (const f of fsx) { const x = JSON.parse(fs.readFileSync(path.join(OUT, 'rows', f), 'utf8')); D.nifty = D.nifty || x.nifty; D.rows.push(...x.rows); D.rand.push(...x.rand); }
  return D;
}
function summarize() {
  const days = [...new Set(fs.readdirSync(path.join(OUT, 'rows')).map(f => f.slice(0, 10)))].filter(d => d >= FROM && d <= TO).sort();
  const all = [], rand = [];
  for (const d of days) { const D = load(d); fs.writeFileSync(path.join(OUT, `${d}.md`), dayReport(d, D)); all.push(...D.rows); rand.push(...D.rand); }
  if (days.length < 2) return;
  const months = [...new Set(days.map(d => d.slice(0, 7)))];
  const L = [`# One-Side backtest ${FROM} → ${TO} (${days.length} days, ${new Set(all.map(x => x.sym)).size} stocks)`, '',
    'Entry = next 1-min open after the alert bar closes · trend trade: stop 0.5 daily ATR, exit 15:15 · cost 0.06 % · INFO_ONLY.', '',
    '## Groups (all days; "(hindsight)" rows use later information — not tradable)', ...groupTable(all, rand), '', '## By month (Trend PF) — stability check',
    '| Group | ' + months.join(' | ') + ' |', '|---|' + months.map(() => '---|').join('')];
  for (const [g, fn] of GROUPS.slice(0, 9)) L.push(`| ${g} | ` + months.map(m => { const s = stats(all.filter(x => x.day.startsWith(m) && fn(x))); return s.n ? `${s.pf} (n ${s.n})` : '—'; }).join(' | ') + ' |');
  L.push('| RANDOM | ' + months.map(m => pf(rand.filter(x => x.day.startsWith(m)).map(x => x.trendR))).join(' | ') + ' |');
  fs.writeFileSync(path.join(OUT, `SUMMARY-${FROM}_${TO}.md`), L.join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, `SUMMARY-${FROM}_${TO}.json`), JSON.stringify({ days: days.length, groups: GROUPS.map(([g, fn]) => [g, stats(all.filter(fn))]), random: { n: rand.length, pf: pf(rand.map(x => x.trendR)) } }, null, 1));
}
if (!A['summary-only']) computeRange();
if (PN === 1 || A['summary-only']) summarize();
