#!/usr/bin/env node
'use strict';
/**
 * dhan-vs-upstox-chain — the same option chain from both brokers, strike by strike.
 *
 *   node tools/dhan-vs-upstox-chain.js [SYMBOL…]     default: POWERGRID RELIANCE SBIN
 *
 * WHY THIS COMES BEFORE THE SWITCH
 *
 *   Swapping the feed is a one-line change; being sure the new feed says the same
 *   thing is not. Every number this bot reasons about — premium, open interest,
 *   implied volatility — would silently change meaning if the two sources disagreed.
 *   So they are compared on the same strikes at the same moment, and the differences
 *   are counted rather than assumed away.
 *
 * WHAT A DIFFERENCE MEANS
 *
 *   LTP differing by a rupee after the close is two brokers reporting two different
 *   last trades, not a bug. OI differing at all is serious: it is an exchange figure
 *   and both should carry the same one. IV differing is expected — each broker
 *   computes it with its own model and rate assumptions.
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'node_modules', 'dotenv')).config({ path: path.join(ROOT, '.env') });
const fs = require('fs');
const A = require(path.join(ROOT, 'dhan-auth.js'));
const { StockChain } = require(path.join(ROOT, 'stock-chain.js'));

const MAP = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), 'utf8')).map;
const BASE = String(process.env.DHAN_BASE_URL || 'https://api.dhan.co').replace(/\/+$/, '');
const CLIENT = String(process.env.DHAN_CLIENT_CODE || process.env.DHAN_CLIENT_ID || '').trim();
const GAP = Number(process.env.DHAN_CHAIN_MIN_GAP_MS || 3100);
const SEG = { E: 'NSE_EQ', D: 'NSE_FNO', I: 'IDX_I' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const symbols = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const SYMS = symbols.length ? symbols.map((s) => s.toUpperCase()) : ['POWERGRID', 'RELIANCE', 'SBIN'];

async function dhanPost(url, token, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'access-token': token, 'client-id': CLIENT },
    body: JSON.stringify(body), signal: AbortSignal.timeout(Number(process.env.DHAN_TIMEOUT_MS || 20000)),
  });
  const txt = await r.text();
  let j = null; try { j = JSON.parse(txt); } catch (_) { /* reported by the caller */ }
  return { status: r.status, json: j, text: txt };
}

const n2 = (x) => (x === null || x === undefined || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 100) / 100);
const pctDiff = (a, b) => (a > 0 && b > 0 ? Math.abs(a - b) / ((a + b) / 2) * 100 : null);

(async () => {
  const tok = await A.ensureValid();
  if (!tok.ok) { console.log(`no Dhan token: ${tok.message}`); process.exit(1); }
  const token = tok.token;
  const up = new StockChain();

  for (const sym of SYMS) {
    const m = MAP[sym];
    if (!m || !m.options) { console.log(`\n${sym}: not in the Dhan map — skipped`); continue; }
    console.log(`\n══ ${sym} ═══════════════════════════════════════════════════`);

    /* Upstox, through the module the bot actually uses */
    const u = await up.getFull(sym);
    if (!u || !u.ok) { console.log(`   Upstox: FAILED ${(u && (u.reason || u.detail)) || 'no answer'}`); continue; }
    const uStrikes = new Map();
    for (const row of u.rows || []) {
      const k = Number(row.strike_price);
      const c = (row.call_options && row.call_options.market_data) || {}, p = (row.put_options && row.put_options.market_data) || {};
      const cg = (row.call_options && row.call_options.option_greeks) || {}, pg = (row.put_options && row.put_options.option_greeks) || {};
      uStrikes.set(k, { ceLtp: n2(c.ltp), ceOi: c.oi ?? null, ceVol: c.volume ?? null, ceIv: n2(cg.iv),
                        peLtp: n2(p.ltp), peOi: p.oi ?? null, peVol: p.volume ?? null, peIv: n2(pg.iv) });
    }
    console.log(`   Upstox: expiry ${u.expiry} · ${uStrikes.size} strikes · spot ${n2((u.rows[0] || {}).underlying_spot_price)}`);

    /* Dhan */
    await sleep(GAP);
    const uid = Number(m.options.underlyingSecurityId);
    const useg = SEG[m.options.segment] || 'NSE_FNO';
    const el = await dhanPost(`${BASE}/v2/optionchain/expirylist`, token, { UnderlyingScrip: uid, UnderlyingSeg: useg });
    const expiries = (el.json && (el.json.data || el.json.Data)) || [];
    if (!expiries.length) { console.log(`   Dhan: no expiry list (HTTP ${el.status}) ${String(el.text).slice(0, 120)}`); continue; }
    const want = expiries.includes(u.expiry) ? u.expiry : expiries[0];
    await sleep(GAP);
    const ch = await dhanPost(`${BASE}/v2/optionchain`, token, { UnderlyingScrip: uid, UnderlyingSeg: useg, Expiry: want });
    const oc = ch.json && ch.json.data ? ch.json.data : null;
    if (!oc || !oc.oc) { console.log(`   Dhan: no chain (HTTP ${ch.status}) ${String(ch.text).slice(0, 160)}`); continue; }
    const dStrikes = new Map();
    for (const [k, v] of Object.entries(oc.oc)) {
      const ce = v.ce || {}, pe = v.pe || {};
      dStrikes.set(Number(k), { ceLtp: n2(ce.last_price), ceOi: ce.oi ?? null, ceVol: ce.volume ?? null, ceIv: n2(ce.implied_volatility),
                                peLtp: n2(pe.last_price), peOi: pe.oi ?? null, peVol: pe.volume ?? null, peIv: n2(pe.implied_volatility) });
    }
    console.log(`   Dhan:   expiry ${want} · ${dStrikes.size} strikes · spot ${n2(oc.last_price)}${want !== u.expiry ? '  ← DIFFERENT EXPIRY, not comparable' : ''}`);
    if (want !== u.expiry) continue;

    /* the comparison */
    const both = [...uStrikes.keys()].filter((k) => dStrikes.has(k)).sort((a, b) => a - b);
    const onlyU = [...uStrikes.keys()].filter((k) => !dStrikes.has(k));
    const onlyD = [...dStrikes.keys()].filter((k) => !uStrikes.has(k));
    let oiSame = 0, oiDiff = [], ltpClose = 0, ltpFar = [], ivPairs = [];
    for (const k of both) {
      const a = uStrikes.get(k), b = dStrikes.get(k);
      for (const side of ['ce', 'pe']) {
        const oA = a[`${side}Oi`], oB = b[`${side}Oi`];
        if (oA !== null && oB !== null) { if (Number(oA) === Number(oB)) oiSame++; else oiDiff.push({ k, side, a: oA, b: oB }); }
        const lA = a[`${side}Ltp`], lB = b[`${side}Ltp`];
        const d = pctDiff(lA, lB);
        if (d !== null) { if (d <= 1) ltpClose++; else ltpFar.push({ k, side, a: lA, b: lB, d: n2(d) }); }
        const vA = a[`${side}Iv`], vB = b[`${side}Iv`];
        if (vA > 0 && vB > 0) ivPairs.push(Math.abs(vA - vB));
      }
    }
    const med = (arr) => (arr.length ? [...arr].sort((x, y) => x - y)[Math.floor(arr.length / 2)] : null);
    console.log(`   strikes: ${both.length} in both · ${onlyU.length} only Upstox · ${onlyD.length} only Dhan`);
    console.log(`   open interest: ${oiSame} identical · ${oiDiff.length} differ${oiDiff.length ? '  ← an exchange figure; both should match' : '  ✓'}`);
    console.log(`   last price:    ${ltpClose} within 1% · ${ltpFar.length} further apart`);
    console.log(`   implied vol:   median gap ${n2(med(ivPairs))} points across ${ivPairs.length} pairs (each broker uses its own model)`);
    for (const d of oiDiff.slice(0, 5)) console.log(`      OI  ${d.k} ${d.side.toUpperCase()}  Upstox ${d.a}  Dhan ${d.b}`);
    for (const d of ltpFar.slice(0, 5)) console.log(`      LTP ${d.k} ${d.side.toUpperCase()}  Upstox ${d.a}  Dhan ${d.b}  (${d.d}% apart)`);
  }
  console.log('\nnote: after the close both feeds carry static end-of-day values, which is the cleanest moment to compare.');
})();
