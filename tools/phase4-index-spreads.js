'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   phase4-index-spreads — MEASURED quoted spreads of index options, for the
   Phase 4 fill model (docs/218 §3). Read only, no network.

   Source: data/warehouse/L0_raw/chain/<INST>/<day>.jsonl — the bot's own Dhan
   option-chain captures (NIFTY, BANKNIFTY, SENSEX; every ~5 min), bid / ask per
   strike. Window 09:30-15:15 IST (the capture's `ts`), near expiry only.
   spread % = (ask − bid) / mid × 100, legs with bid > 0, ask ≥ bid.
   Buckets: moneyness 0 (ATM) … 10 strikes OTM, and day type: "0-1" = expiry day
   or the session before it, "2+" = the rest (route D convention, docs/196).
   FINNIFTY / MIDCPNIFTY are not captured → no measurement; the fill model uses
   the WORST of the three measured indices for them (stated, not measured).

   Writes bt-data/phase4/index-spreads.json.
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..'); // was old-PC hardcoded path
const DIR = path.join(ROOT, 'data', 'warehouse', 'L0_raw', 'chain');
const OUTF = path.join(ROOT, 'bt-data', 'phase4', 'index-spreads.json');
const IST = 330 * 60000;
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const cal = require(path.join(ROOT, 'market-calendar.js'));

function run() {
  const out = { generatedAt: new Date().toISOString(), source: 'data/warehouse/L0_raw/chain (Dhan chain captures, bid/ask)', window: '09:30-15:15 IST', unit: 'full spread % of mid', byInst: {} };
  for (const inst of fs.readdirSync(DIR)) {
    const acc = {}; let snaps = 0, days = new Set();
    for (const f of fs.readdirSync(path.join(DIR, inst)).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(x))) {
      const day = f.slice(0, 10);
      let lines; try { lines = fs.readFileSync(path.join(DIR, inst, f), 'utf8').split('\n'); } catch (_) { continue; }
      for (const L of lines) {
        if (!L) continue; let j; try { j = JSON.parse(L); } catch (_) { continue; }
        if (!j || j.kind !== 'chain' || !Array.isArray(j.strikes) || !(j.spot > 0) || !j.expiry) continue;
        const ist = new Date(Number(j.ts) + IST).toISOString(); if (ist.slice(0, 10) !== day) continue;
        const m = Number(ist.slice(11, 13)) * 60 + Number(ist.slice(14, 16)); if (m < 570 || m > 915) continue;
        const ks = j.strikes.map((s) => s.k).sort((a, b) => a - b);
        let atm = ks[0]; for (const k of ks) if (Math.abs(k - j.spot) < Math.abs(atm - j.spot)) atm = k;
        const ai = ks.indexOf(atm);
        let dte = 0, d = day; for (let i = 0; i < 10 && d < j.expiry; i++) { d = cal.nextTradingDay(d); dte++; }
        const bucket = dte <= 1 ? '0-1' : '2+';
        snaps++; days.add(day);
        for (const s of j.strikes) {
          const off = ks.indexOf(s.k) - ai;
          for (const [side, leg] of [['CE', s.ce], ['PE', s.pe]]) {
            if (!leg || !(leg.bid > 0) || !(leg.ask >= leg.bid)) continue;
            const otm = side === 'CE' ? off : -off;            // + = out of the money
            if (otm < 0 || otm > 10) continue;
            const mid = (leg.bid + leg.ask) / 2; const sp = (leg.ask - leg.bid) / mid * 100;
            const k = `${bucket}|${otm}`; (acc[k] = acc[k] || []).push(sp);
          }
        }
      }
    }
    const res = {}; for (const [k, a] of Object.entries(acc)) res[k] = { n: a.length, p50: +median(a).toFixed(3) };
    out.byInst[inst] = { snaps, days: days.size, buckets: res };
  }
  fs.mkdirSync(path.dirname(OUTF), { recursive: true });
  fs.writeFileSync(OUTF, JSON.stringify(out, null, 1));
  return out;
}
if (require.main === module) console.log(JSON.stringify(run(), null, 1));
module.exports = { run, OUTF };
