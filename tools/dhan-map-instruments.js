#!/usr/bin/env node
'use strict';
/**
 * dhan-map-instruments — every F&O stock's Dhan identifier, from Dhan's own master.
 *
 *   node tools/dhan-map-instruments.js [--write] [--refresh]
 *
 * WHY THIS IS A SEPARATE STEP
 *
 *   Upstox names an instrument `NSE_EQ|INE002A01018`; Dhan names it by a numeric
 *   SECURITY_ID inside a segment. Nothing in this repository could translate between
 *   them, so every Dhan call would have been a guess. This builds the map ONCE from
 *   Dhan's published master and writes what it could and could not resolve.
 *
 * WHAT IT REFUSES
 *
 *   To guess. A symbol that cannot be matched on ISIN and cannot be matched on the
 *   exchange's own trading symbol is reported as UNMAPPED, not approximated by a
 *   similar name. An option chain fetched for the wrong company is worse than no
 *   chain at all, and the whole point of the Instrument Registry is that it fails
 *   closed.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'data', 'dhan');
const CSV = path.join(DIR, 'api-scrip-master-detailed.csv');
const OUT = path.join(DIR, 'instrument-map.json');
const URL = 'https://images.dhan.co/api-data/api-scrip-master-detailed.csv';
const WRITE = process.argv.includes('--write');
const REFRESH = process.argv.includes('--refresh');

/* a CSV line, respecting quotes */
function cells(line) {
  const out = []; let cur = '', q = false;
  for (const ch of line) {
    if (ch === '"') { q = !q; continue; }
    if (ch === ',' && !q) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

(async () => {
  if (REFRESH || !fs.existsSync(CSV)) {
    process.stdout.write('downloading Dhan\'s scrip master… ');
    const r = await fetch(URL, { signal: AbortSignal.timeout(180000) });
    if (!r.ok) { console.log(`FAILED HTTP ${r.status}`); process.exit(1); }
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(CSV, Buffer.from(await r.arrayBuffer()));
    console.log(`${(fs.statSync(CSV).size / 1e6).toFixed(1)} MB`);
  }
  const age = (Date.now() - fs.statSync(CSV).mtimeMs) / 3600000;
  console.log(`master: ${(fs.statSync(CSV).size / 1e6).toFixed(1)} MB, ${age.toFixed(1)} h old${age > 24 ? '  ← older than a day; pass --refresh' : ''}`);

  /* ── our side ─────────────────────────────────────────────────────────── */
  const uni = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'stock-universe.json'), 'utf8')).stocks.filter((r) => r && r.f === 1);
  const master = JSON.parse(fs.readFileSync(path.join(ROOT, 'market-data', 'india_stock_master.json'), 'utf8'));
  const isinBySym = new Map();
  for (const r of master) if (r && r.nse_symbol && r.isin) isinBySym.set(String(r.nse_symbol).toUpperCase(), String(r.isin).trim());
  console.log(`ours: ${uni.length} F&O symbols, ${uni.filter((r) => isinBySym.has(String(r.s).toUpperCase())).length} with an ISIN`);

  /* ── Dhan's side ──────────────────────────────────────────────────────── */
  const lines = fs.readFileSync(CSV, 'utf8').split(/\r?\n/);
  const head = cells(lines[0]).map((h) => h.trim().toUpperCase());
  const col = (n) => head.indexOf(n);
  const C = { exch: col('EXCH_ID'), seg: col('SEGMENT'), sec: col('SECURITY_ID'), isin: col('ISIN'), inst: col('INSTRUMENT'),
              uSec: col('UNDERLYING_SECURITY_ID'), uSym: col('UNDERLYING_SYMBOL'), sym: col('SYMBOL_NAME'), disp: col('DISPLAY_NAME'),
              type: col('INSTRUMENT_TYPE'), series: col('SERIES'), lot: col('LOT_SIZE'), exp: col('SM_EXPIRY_DATE'),
              strike: col('STRIKE_PRICE'), opt: col('OPTION_TYPE'), tick: col('TICK_SIZE') };
  if (Object.values(C).some((i) => i < 0)) { console.log('the master is missing a column this tool needs:', head.join(',')); process.exit(1); }

  const eqByIsin = new Map(), eqBySym = new Map();
  const optUnderlying = new Map();          // underlying symbol → { secId, seg, lots:Set, expiries:Set, strikes:number, tick:Set }
  const instCount = {};
  let rows = 0;
  for (let i = 1; i < lines.length; i++) {
    const L = lines[i];
    if (!L) continue;
    const c = cells(L);
    if (c.length < head.length - 2) continue;
    rows++;
    const inst = (c[C.inst] || '').trim().toUpperCase();
    instCount[inst] = (instCount[inst] || 0) + 1;
    const exch = (c[C.exch] || '').trim().toUpperCase();
    if (exch !== 'NSE') continue;
    if (inst === 'EQUITY') {
      const series = (c[C.series] || '').trim().toUpperCase();
      if (series && series !== 'EQ') continue;          // BE/BZ series are not the F&O underlying
      const isin = (c[C.isin] || '').trim();
      const row = { securityId: (c[C.sec] || '').trim(), symbol: (c[C.sym] || '').trim().toUpperCase(),
                    display: (c[C.disp] || '').trim(), isin, segment: (c[C.seg] || '').trim(), tick: Number(c[C.tick]) || null };
      if (isin && !eqByIsin.has(isin)) eqByIsin.set(isin, row);
      if (row.symbol && !eqBySym.has(row.symbol)) eqBySym.set(row.symbol, row);
    } else if (inst === 'OPTSTK' || inst === 'OPTIDX') {
      const u = (c[C.uSym] || '').trim().toUpperCase();
      if (!u) continue;
      let e = optUnderlying.get(u);
      if (!e) { e = { underlyingSymbol: u, underlyingSecurityId: (c[C.uSec] || '').trim(), segment: (c[C.seg] || '').trim(),
                      instrument: inst, lots: new Set(), expiries: new Set(), ticks: new Set(), contracts: 0 };
                optUnderlying.set(u, e); }
      e.contracts++;
      if (c[C.lot]) e.lots.add(String(Number(c[C.lot])));
      if (c[C.exp]) e.expiries.add(String(c[C.exp]).slice(0, 10));
      if (c[C.tick]) e.ticks.add(String(Number(c[C.tick])));
    }
  }
  console.log(`master rows ${rows} · NSE equities (EQ series) ${eqByIsin.size} · option underlyings ${optUnderlying.size}`);
  console.log(`instrument kinds: ${Object.entries(instCount).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(' · ')}`);

  /* ── the match ────────────────────────────────────────────────────────── */
  const mapped = {}, unmapped = [];
  let byIsin = 0, bySymbol = 0, noOptions = 0;
  for (const r of uni) {
    const sym = String(r.s).toUpperCase();
    const isin = isinBySym.get(sym);
    let eq = isin ? eqByIsin.get(isin) : null;
    let how = eq ? 'ISIN' : null;
    if (!eq) { eq = eqBySym.get(sym); how = eq ? 'trading symbol' : null; }
    const opt = optUnderlying.get(sym) || null;
    if (!eq && !opt) { unmapped.push({ symbol: sym, why: 'neither an EQ row nor an option underlying carries this name or ISIN' }); continue; }
    if (how === 'ISIN') byIsin++; else if (how === 'trading symbol') bySymbol++;
    if (!opt) noOptions++;
    mapped[sym] = {
      equity: eq ? { securityId: eq.securityId, segment: eq.segment || 'NSE_EQ', matchedBy: how, isin: eq.isin || null, tick: eq.tick } : null,
      options: opt ? { underlyingSecurityId: opt.underlyingSecurityId || (eq && eq.securityId) || null,
                       segment: opt.segment || 'NSE_FNO', instrument: opt.instrument,
                       lotSizes: [...opt.lots], expiries: [...opt.expiries].sort().slice(0, 8), contracts: opt.contracts,
                       ticks: [...opt.ticks] } : null,
    };
  }
  const n = Object.keys(mapped).length;
  console.log(`\nmapped ${n} of ${uni.length}  (by ISIN ${byIsin}, by trading symbol ${bySymbol})`);
  console.log(`of those, ${noOptions} have NO option contracts in the master`);
  if (unmapped.length) {
    console.log(`UNMAPPED ${unmapped.length}: ${unmapped.slice(0, 12).map((u) => u.symbol).join(', ')}${unmapped.length > 12 ? '…' : ''}`);
    console.log('  these are reported, never approximated — a chain fetched for the wrong company is worse than none');
  }

  /* ── does Dhan agree with our own registry about the lot size? ─────────── */
  let agree = 0, differ = [], noLot = 0;
  const ourLot = new Map();
  for (const r of master) if (r && r.nse_symbol && r.lot_size_current) ourLot.set(String(r.nse_symbol).toUpperCase(), Number(r.lot_size_current));
  for (const [sym, m] of Object.entries(mapped)) {
    const theirs = m.options && m.options.lotSizes.length ? Number(m.options.lotSizes[m.options.lotSizes.length - 1]) : null;
    const ours = ourLot.get(sym) || null;
    if (!theirs || !ours) { noLot++; continue; }
    if (theirs === ours) agree++; else differ.push({ sym, ours, theirs });
  }
  console.log(`\nlot size, Dhan against our own master: ${agree} agree · ${differ.length} differ · ${noLot} not comparable`);
  if (differ.length) for (const d of differ.slice(0, 10)) console.log(`   ${d.sym.padEnd(12)} ours ${String(d.ours).padStart(6)}  Dhan ${String(d.theirs).padStart(6)}`);

  const payload = { builtAt: new Date().toISOString(), source: URL, masterBytes: fs.statSync(CSV).size,
                    counts: { universe: uni.length, mapped: n, unmapped: unmapped.length, byIsin, bySymbol, withoutOptions: noOptions,
                              lotAgree: agree, lotDiffer: differ.length },
                    lotDisagreements: differ, unmapped, map: mapped };
  if (WRITE) { fs.writeFileSync(OUT, JSON.stringify(payload, null, 1)); console.log(`\nwritten ${OUT}`); }
  else console.log('\n(dry run — pass --write to save the map)');
})();
