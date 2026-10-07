'use strict';
/* @test:unit — 03-10-2026 (owner: "oi per thi btst"): the stock's PCR change and its F&O OI build-up move the BTST
   score by at most ±2 and say why; the 7 rules and CALL/PUT/WAIT are untouched. */
const assert = require('assert'); const os = require('os'); const fs = require('fs'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const B = require('../btst.js');
const at = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
(async () => {
  console.log('btst — OI around the contract\n');
  ok(B.futBuild(2, 5) === 'LONG BUILD-UP' && B.futBuild(-2, 5) === 'SHORT BUILD-UP' && B.futBuild(2, -5) === 'SHORT COVERING' && B.futBuild(-2, -5) === 'LONG UNWINDING' && B.futBuild(2, 0.5) === null, 'build-up from price move and OI change (under 1% = none)');
  let o = B.oiPlus('CE', 0.12, 'LONG BUILD-UP'); ok(o.plus === 2 && /PCR/.test(o.why) && /long build-up/.test(o.why), 'CE: PCR up + long build-up → +2');
  o = B.oiPlus('PE', 0.12, 'LONG BUILD-UP'); ok(o.plus === -2, 'PE: the same readings → −2');
  o = B.oiPlus('CE', 0.02, null); ok(o.plus === 0 && o.why === null, 'PCR change under 0.05 and no build-up → 0, nothing said');

  const DAY = '2026-10-06', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btoi-'));
  const items = new Map(), Q = { NSE_EQ: {}, NSE_FNO: {} };
  const past = ['2026-10-01', '2026-10-05'].flatMap((d) => [{ t: at(d, 9, 15), c: 10, v: 5000, day: d }, { t: at(d, 9, 20), c: 10, v: 5000, day: d }]);
  for (let i = 0; i < 22; i++) { const sym = i ? 'S' + i : 'HDFCBANK', id = String(100 + i); items.set('S:' + sym, { key: 'S:' + sym, kind: 'STOCK', sym, securityId: id, segment: 'NSE_EQ', cand: new Map(), past: [] }); Q.NSE_EQ[id] = { last_price: 109, ohlc: { close: 100, high: 110, low: 90 }, atp: 100, volume: 1e6 }; }
  const add = (type, strike, sid, oi, last) => { const key = `HDFCBANK|${type}|${strike}|2026-10-27`; items.set(key, { key, kind: type, type, sym: 'HDFCBANK', strike, expiry: '2026-10-27', securityId: sid, segment: 'NSE_FNO', cand: new Map(), past }); Q.NSE_FNO[sid] = { last_price: last, ohlc: { close: 10, high: last + 0.5, low: 9 }, atp: last - 1, volume: 30000, oi }; return key; };
  const ce = add('CE', 105, '9001', 5000, 12), pe = add('PE', 105, '9002', 9000, 11);
  /* previous session: CE 4000, PE 5000 → PCR 1.25; now CE 5000, PE 9000 → PCR 1.8 (put writing grew faster) */
  fs.writeFileSync(path.join(dir, 'oi-2026-10-05.json'), JSON.stringify({ oi: { [ce]: 4000, [pe]: 5000 } }));
  const feed = { take: (seg, ids) => { const out = {}, need = []; for (const id of ids) (Q[seg][id] ? (out[id] = Q[seg][id]) : need.push(id)); return { out, need }; } };
  const futMap = new Map([['HDFCBANK', { prevOI: 100000, changeInOI: 6000 }]]);
  const X = B(null, { cfg: { oiInScore: true }, EX: { S: { items } }, dir, now: () => at(DAY, 14, 45), noTimer: true, feeds: () => [['dhan', feed]], banList: async () => ({ ok: true, symbols: [] }),
    futOi: async () => ({ ok: true, at: '06-Oct-2026 14:40:00', map: futMap }), cfgFile: path.join(__dirname, '..', 'config', 'btst-events.json') });
  await X.scan();
  const rc = X.S.rows.find((r) => r.key === ce), rp = X.S.rows.find((r) => r.key === pe);
  ok(rc.oiCtx.pcr === 1.8 && rc.oiCtx.pcrChg === 0.55 && rc.oiCtx.build === 'LONG BUILD-UP' && rc.oiCtx.futOiChgPct === 6, 'stock readings: PCR 1.8 (+0.55 vs previous 15:25), F&O OI +6% with price up = long build-up');
  ok(rc.score === Math.min(10, rc.baseScore + 2) && rc.oiCtx.plus === 2 && rp.oiCtx.plus === -2 && rp.score === Math.max(1, rp.baseScore - 2), 'CE score +2, PE score −2 (capped 1–10), each with its reason');
  const jc = B.judge({ ...rc }), jp = B.judge({ ...rp });
  ok(jc.side === rc.side && jc.score === rc.baseScore && jc.passes === rc.passes && jp.side === rp.side && jp.score === rp.baseScore, 'the 7 rules, the side and the base score are exactly what judge() gives — OI only moves the final score');
  ok(X.S.notes.some((t) => /F&O OI \(NSE\) as of 06-Oct-2026/.test(t)), 'the note says which NSE OI time was used');
  /* NSE OI from another day is not used */
  const Y = B(null, { cfg: { oiInScore: true }, EX: { S: { items } }, dir, now: () => at(DAY, 14, 45), noTimer: true, feeds: () => [['dhan', feed]], banList: async () => ({ ok: true, symbols: [] }),
    futOi: async () => ({ ok: true, at: '01-Oct-2026 15:40:12', map: futMap }), cfgFile: path.join(__dirname, '..', 'config', 'btst-events.json') });
  await Y.scan(); const yc = Y.S.rows.find((r) => r.key === ce);
  ok(yc.oiCtx.build === null && yc.oiCtx.plus === 1 && Y.S.notes.some((t) => /not today's, not used/.test(t)), 'NSE OI of an older day is not used (only the PCR counts), and that is said');
  /* default (owner, 03-10): shown only — the score is not moved until the OI scorecard shows an edge */
  const Z = B(null, { EX: { S: { items } }, dir, now: () => at(DAY, 14, 45), noTimer: true, feeds: () => [['dhan', feed]], banList: async () => ({ ok: true, symbols: [] }),
    futOi: async () => ({ ok: true, at: '06-Oct-2026 14:40:00', map: futMap }), cfgFile: path.join(__dirname, '..', 'config', 'btst-events.json') });
  await Z.scan(); const zc = Z.S.rows.find((r) => r.key === ce);
  ok(zc.oiCtx.plus === 2 && zc.oiCtx.inScore === false && zc.score === zc.baseScore, 'by default the OI view (+2) is shown but the score is not moved');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
