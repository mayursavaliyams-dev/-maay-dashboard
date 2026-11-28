#!/usr/bin/env node
/* Read-only: measure the hit-rate of the OI CALL/PUT signal used in the DR
   reports. For each OI day (oi-YYYY-MM-DD.jsonl) and each stock, signal =
     CALL: day CE OI +5% AND day PE OI -5%
     PUT : day PE OI +5% AND day CE OI -5%
     else: WAIT
   Forward stock move = close[D+5 trading days] / close[D] - 1 (official EOD
   prices from data/events/events.db price_daily).
   Hit (CALL) = fwd > +1.0%; Hit (PUT) = fwd < -1.0%; |fwd|<=1.0% = AMBIGUOUS.
   No option P&L is claimed — this measures the SIGNAL's directional hit on
   the underlying stock only.
*/
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const OI_DIR = ROOT + '/data/ema-scanner/iv-history/';
const STOCKS = (process.argv[2] || 'ALL').split(',');
const OI_THRESHOLD = 5;    // % OI change to call a directional signal
const MOVE_THRESHOLD = 1.0; // % forward stock move to call a hit

const db = new DatabaseSync(ROOT + '/data/events/events.db', { readOnly: true });
const symId = {};
db.prepare('SELECT nse_symbol, symbol_id FROM symbol').all().forEach(r => { symId[r.nse_symbol] = r.symbol_id; });

// forward prices: map symbol -> array of {date, close} sorted
const prices = {};
db.prepare("SELECT s.nse_symbol, p.trade_date, p.close FROM price_daily p JOIN symbol s ON s.symbol_id=p.symbol_id WHERE p.quality='OFFICIAL_EOD' ORDER BY p.trade_date").all()
  .forEach(r => { (prices[r.nse_symbol] ||= []).push([r.trade_date, r.close]); });

// trading days list for +5 step
const tdays = db.prepare("SELECT trade_date FROM trading_day WHERE session_type='REGULAR' ORDER BY trade_date").all().map(r => r.trade_date);

function dayOI(file, sym) {
  // first/last OI of that file for sym CE/PE
  let ceF = null, ceL = null, peF = null, peL = null;
  for (const line of fs.readFileSync(OI_DIR + file, 'utf8').split('\n')) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch (e) { continue; }
    if (j.k === sym + '|CE') { if (ceF === null) ceF = j.oi; ceL = j.oi; }
    else if (j.k === sym + '|PE') { if (peF === null) peF = j.oi; peL = j.oi; }
  }
  if (ceF === null || peF === null) return null; // not in that day's feed
  return {
    ceP: ceF ? ((ceL - ceF) / ceF * 100) : 0,
    peP: peF ? ((peL - peF) / peF * 100) : 0,
  };
}

function fwdMove(sym, date, nDays) {
  const arr = prices[sym]; if (!arr) return null;
  const i = tdays.indexOf(date); if (i < 0) return null;
  const j = i + nDays; if (j >= tdays.length) return null;
  // close on date (find it; some dates may be missing for a symbol)
  const row = arr.find(r => r[0] === date);
  const row2 = arr.find(r => r[0] === tdays[j]);
  if (!row || !row2) return null;
  return (row2[1] - row[1]) / row[1] * 100;
}

const oiFiles = fs.readdirSync(OI_DIR).filter(f => f.startsWith('oi-') && f.endsWith('.jsonl')).sort();
console.log('OI days:', oiFiles.join(', '));
console.log('Thresholds: OI ' + OI_THRESHOLD + '%, fwd 5d move ' + MOVE_THRESHOLD + '%\n');

let total = { CALL: 0, PUT: 0, hit: 0, amb: 0, miss: 0 };
const per = {};
for (const f of oiFiles) {
  const date = f.slice(3, 13);
  for (const sym of (STOCKS[0] === 'ALL' ? Object.keys(symId).filter(s => STOCKS.length === 1 || Object.keys(prices).includes(s)) : STOCKS)) {
    if (!prices[sym]) continue;
    const oi = dayOI(f, sym);
    if (!oi) continue;
    let sig = 'WAIT';
    if (oi.ceP >= OI_THRESHOLD && oi.peP <= -OI_THRESHOLD) sig = 'CALL';
    else if (oi.peP >= OI_THRESHOLD && oi.ceP <= -OI_THRESHOLD) sig = 'PUT';
    if (sig === 'WAIT') continue;
    total[sig]++;
    const mv = fwdMove(sym, date, 5);
    if (mv === null) continue; // forward data unavailable — do not count
    const hit = sig === 'CALL' ? mv > MOVE_THRESHOLD : mv < -MOVE_THRESHOLD;
    const amb = Math.abs(mv) <= MOVE_THRESHOLD;
    if (amb) { total.amb++; } else { total[hit ? 'hit' : 'miss']++; }
    ((per[sym] ||= [])).push({ d: date, sig, oiCe: +oi.ceP.toFixed(1), oiPe: +oi.peP.toFixed(1), fwd5d: +mv.toFixed(2), res: amb ? 'AMBIG' : (hit ? 'HIT' : 'MISS') });
  }
}
for (const [sym, rows] of Object.entries(per)) {
  const h = rows.filter(r => r.res === 'HIT').length, a = rows.filter(r => r.res === 'AMBIG').length, m = rows.filter(r => r.res === 'MISS').length;
  const n = h + m;
  console.log('\n' + sym + ': directional signals=' + rows.length + '  (HIT ' + h + ' / AMBIG ' + a + ' / MISS ' + m + ')' + (n ? '  hit-rate(excl.ambiguous)=' + Math.round(100 * h / n) + '%' : ''));
  rows.forEach(r => console.log('   ' + r.d + ' ' + r.sig.padEnd(4) + ' CE' + r.oiCe + '% PE' + r.oiPe + '% -> fwd5d ' + r.fwd5d + '% = ' + r.res));
}
console.log('\nTOTAL: CALL sig=' + total.CALL + ' PUT sig=' + total.PUT + ' | HIT=' + total.hit + ' AMBIG=' + total.amb + ' MISS=' + total.miss
  + '  hit-rate(excl.ambiguous)=' + ((total.hit + total.miss) ? Math.round(100 * total.hit / (total.hit + total.miss)) : 'n/a') + '%');
console.log('CAVEAT: underlying-stock 5-day forward move only — NOT option P&L. Small sample; dates with missing forward prices are excluded, never imputed.');
