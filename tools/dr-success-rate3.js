#!/usr/bin/env node
/* Read-only, single-pass: hit-rate of the OI CALL/PUT signal (oi-*.jsonl) vs
   forward 5-TRADING-DAY underlying move (OFFICIAL_EOD prices, events.db).
   Signal day D: from oi-YYYY-MM-DD.jsonl, first vs last OI tick of the day.
   CALL: CE +5% & PE -5%; PUT: PE +5% & CE -5%. Hit: fwd5d > +1% (CALL) /
   < -1% (PUT); |fwd|<=1% = AMBIG. Excluded when forward price missing.
   UNDERLYING STOCK move only - NOT option P&L.
*/
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const OI_DIR = ROOT + '/data/ema-scanner/iv-history/';
const LIST = (process.argv[2] || 'ALL').split(',');
const OITH = +process.argv[3]||25, MVTH = 1.0, NFORW = 5;

const db = new DatabaseSync(ROOT + '/data/events/events.db', { readOnly: true });
const prices = {}; // sym -> Map(date -> close)
db.prepare("SELECT s.nse_symbol, p.trade_date, p.close FROM price_daily p JOIN symbol s ON s.symbol_id=p.symbol_id WHERE p.quality='OFFICIAL_EOD'").all()
  .forEach(r => { (prices[r.nse_symbol] ||= new Map()).set(r.trade_date, r.close); });
const tdays = db.prepare("SELECT trade_date FROM trading_day WHERE session_type='REGULAR' ORDER BY trade_date").all().map(r => r.trade_date);
const tidx = new Map(tdays.map((d, i) => [d, i]));
const stockSet = LIST[0] === 'ALL' ? Object.keys(prices) : LIST.filter(s => prices[s]);
console.log('stocks=' + stockSet.length + ' OITH=' + OITH + '% MVTH=' + MVTH + '% N=' + NFORW);

// parse each OI file ONCE: sym|CE -> {f,l}
function parseDay(file) {
  const o = {};
  for (const line of fs.readFileSync(OI_DIR + file, 'utf8').split('\n')) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch (e) { continue; }
    if (!j.k || !stockSet.includes(j.k.split('|')[0])) continue;
    const e2 = o[j.k] || (o[j.k] = { f: j.oi, l: j.oi });
    e2.l = j.oi;
  }
  return o;
}

const oiFiles = fs.readdirSync(OI_DIR).filter(f => f.startsWith('oi-') && f.endsWith('.jsonl')).sort();
let agg = { CALL: 0, PUT: 0, hit: 0, amb: 0, miss: 0, noFwd: 0, callhit: 0, callmiss: 0, puthit: 0, putmiss: 0 };
const per = {};
for (const f of oiFiles) {
  const date = f.slice(3, 13);
  const i = tidx.get(date);
  const oday = parseDay(f);
  for (const key of Object.keys(oday)) {
    const sym = key.split('|')[0];
    const { f: cf, l: cl, } = oday[key];
    const kpe = oday[key.replace('|CE', '|PE')];
    if (cl === null || !kpe) continue;
    const ceP = cf ? (cl - cf) / cf * 100 : 0;
    const peP = kpe.f ? (kpe.l - kpe.f) / kpe.f * 100 : 0;
    let sig = null;
    if (ceP >= OITH && peP <= -OITH) sig = 'CALL';
    else if (peP >= OITH && ceP <= -OITH) sig = 'PUT';
    if (!sig) continue;
    agg[sig]++;
    if (i === undefined) { agg.noFwd++; continue; }
    const j = i + NFORW; if (j >= tdays.length) { agg.noFwd++; continue; }
    const base = prices[sym].get(date), fwd = prices[sym].get(tdays[j]);
    if (base === undefined || fwd === undefined) { agg.noFwd++; continue; }
    const mv = (fwd - base) / base * 100;
    const amb = Math.abs(mv) <= MVTH;
    const hit = sig === 'CALL' ? mv > MVTH : mv < -MVTH;
    if (amb) agg.amb++; else { agg[hit ? 'hit' : 'miss']++; agg[sig.toLowerCase() + (hit ? 'hit' : 'miss')]++; }
    ((per[sym] ||= [])).push({ d: date, sig, ceP: +ceP.toFixed(1), peP: +peP.toFixed(1), fwd: +mv.toFixed(2), res: amb ? 'AMBIG' : (hit ? 'HIT' : 'MISS') });
  }
}
for (const [sym, rows] of Object.entries(per).sort((a, b) => b[1].length - a[1].length)) {
  const h = rows.filter(r => r.res === 'HIT').length, a = rows.filter(r => r.res === 'AMBIG').length, m = rows.filter(r => r.res === 'MISS').length;
  const n = h + m;
  console.log(sym.padEnd(14) + ' sig=' + String(rows.length).padStart(2) + '  HIT=' + h + ' AMBIG=' + a + ' MISS=' + m + (n ? '  hit%=' + Math.round(100 * h / n) : ''));
  rows.slice(0, 30).forEach(r => console.log('   ' + r.d + ' ' + r.sig + ' CE' + r.ceP + '% PE' + r.peP + '% fwd5d=' + r.fwd + '% ' + r.res));
}
const chn = agg.callhit + agg.callmiss, phn = agg.puthit + agg.putmiss;
console.log('\nTOTAL sig CALL=' + agg.CALL + ' PUT=' + agg.PUT + ' HIT=' + agg.hit + ' AMBIG=' + agg.amb + ' MISS=' + agg.miss + ' noFwdData=' + agg.noFwd
  + ' | CALL hit%=' + (chn ? Math.round(100 * agg.callhit / chn) + '% (' + agg.callhit + '/' + chn + ')' : 'n/a')
  + ' | PUT hit%=' + (phn ? Math.round(100 * agg.puthit / phn) + '% (' + agg.puthit + '/' + phn + ')' : 'n/a')
  + ' | overall hit%(excl.ambiguous,noFwd)=' + (agg.hit + agg.miss ? Math.round(100 * agg.hit / (agg.hit + agg.miss)) : 'n/a') + '%');
console.log('CAVEAT: underlying stock fwd ' + NFORW + '-day move; option P&L NOT measured; small sample; thresholds ' + OITH + '%/' + MVTH + '%.');
