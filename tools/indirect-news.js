'use strict';
/* tools/indirect-news.js — "news making": turn a big WORLD move into F&O-stock news, only along links the
 * history study proved (owner 27-11-2026: indirect news that does not hit a stock directly).
 *
 *   1. Reads data/indirect/links-stats.json (tools/indirect-news-study.js): USABLE links, and WEAK links marked weak.
 *   2. Reads each driver's move now (Yahoo public chart: last price vs previous close).
 *   3. Driver moved ≥ its study threshold → one BOT-MADE news row per linked stock, e.g.
 *        "🧠 Brent crude +2.9% → HINDPETRO: past big crude days, HINDPETRO beat/lagged NIFTY-proxy 61% (n 316, 2023+)"
 *      direction = link dir × driver sign → sentiment positive / negative for the stock.
 *   4. Rows go to data/dhan-news/made-YYYY-MM-DD.jsonl (via 'bot-made'), so tools/dhan-news.js export shows them on
 *      the news pages and the 📰 chip. One row per driver × stock × day × direction.
 * It is an INFERENCE from history, labelled as such — not a reported fact, not advice, no order.
 *
 *   node tools/indirect-news.js            one run
 *   node tools/indirect-news.js --loop     every 15 min, Mon-Fri 07:30-15:30 IST
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const IST = 330 * 60e3;
const istDay = (t) => new Date(t + IST).toISOString().slice(0, 10);

function get(url) {
  return new Promise((res, rej) => https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' }, timeout: 20e3 }, (r) => {
    let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => (r.statusCode === 200 ? res(s) : rej(new Error('HTTP ' + r.statusCode))));
  }).on('error', rej).on('timeout', function () { this.destroy(new Error('timeout')); }));
}
async function quote(sym) {
  const j = JSON.parse(await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=5m`));
  const m = j.chart.result[0].meta; const last = m.regularMarketPrice, prev = m.chartPreviousClose || m.previousClose;
  if (!(last > 0) || !(prev > 0)) throw new Error('no price');
  return { last, prev, pct: (last / prev - 1) * 100, at: m.regularMarketTime ? m.regularMarketTime * 1000 : null };
}

/** pure: stats + driver moves → news rows */
function make({ stats, moves, now = Date.now() }) {
  const day = istDay(now); const rows = [];
  for (const l of stats.links || []) {
    /* WEAK = only one period passed; used only when the RECENT period (2023+) passes */
    const T0 = l.test || {}; const recentOk = T0.n >= 25 && T0.hit >= 55 && T0.meanC2C > 0;
    if (!(l.status === 'USABLE' || (l.status === 'WEAK' && recentOk))) continue;
    const mv = moves[l.driver]; if (!mv || typeof mv.pct !== 'number' || !(l.thresholdPct > 0)) continue;
    if (Math.abs(mv.pct) < l.thresholdPct) continue;
    const s = Math.sign(mv.pct) * l.dir; const T = l.test || {};
    const weak = l.status === 'WEAK';
    const headline = `🧠 ${l.driverName} ${mv.pct >= 0 ? '+' : ''}${mv.pct.toFixed(2)}% → ${l.sym} ${s > 0 ? 'માટે સારું' : 'માટે નબળું'}` +
      ` · ઇતિહાસ: ${T.hit}% વખત બજાર કરતાં ${s > 0 ? 'વધ્યો' : 'ઘટ્યો'} (n ${T.n}, 2023+)${weak ? ' · નબળો સંબંધ' : ''}`;
    const text = `કારણ: ${l.why}. ${l.driverName} ની ચાલ ${mv.pct.toFixed(2)}% (threshold ${l.thresholdPct}%). ` +
      `2023 થી આવા દિવસે ${l.sym} સરેરાશ ${T.meanC2C}% (close-to-close) અને open પછી ${T.meanO2C}% બજાર કરતાં અપેક્ષિત દિશામાં; open પછી સાચું ${T.hitO2C}%. ` +
      `${l.lag === 'same' ? 'આ driver India session દરમિયાન ચાલે છે — context, પહેલો સંકેત નહીં. ' : ''}Bot નું અનુમાન (inference), સમાચાર નહીં · INFO_ONLY.`;
    rows.push({ key: `m-${l.driver}-${l.sym}-${day}-${s > 0 ? 'u' : 'd'}`, headline, text, newsTime: day, sentiment: s > 0 ? 'positive' : 'negative',
      category: 'INDIRECT', subCategory: l.driver, symbol: l.sym, fno: l.sym, firstSeenAt: new Date(now).toISOString(), via: 'bot-made',
      driver: { id: l.driver, pct: Math.round(mv.pct * 100) / 100, at: mv.at || null }, evidence: { status: l.status, test: T } });
  }
  return rows;
}

async function run({ now = Date.now(), dir = path.join(ROOT, 'data', 'dhan-news') } = {}) {
  const stats = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'indirect', 'links-stats.json'), 'utf8'));
  const need = new Set(stats.links.filter((l) => l.status === 'USABLE' || l.status === 'WEAK').map((l) => l.driver));
  const moves = {}, errors = [];
  for (const d of stats.drivers) { if (!need.has(d.id)) continue; try { moves[d.id] = await quote(d.sym); } catch (e) { errors.push(d.id + ': ' + e.message); } await new Promise((r) => setTimeout(r, 300)); }
  const rows = make({ stats, moves, now });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'made-' + istDay(now) + '.jsonl');
  const have = new Set(); try { for (const l of fs.readFileSync(file, 'utf8').split('\n')) if (l.trim()) have.add(JSON.parse(l).key); } catch (_) {}
  const fresh = rows.filter((r) => !have.has(r.key));
  if (fresh.length) fs.appendFileSync(file, fresh.map((r) => JSON.stringify(r)).join('\n') + '\n');
  try { require('./dhan-news.js').exportSnapshot(); } catch (_) { /* next export picks them up */ }
  const status = { at: new Date(now).toISOString(), drivers: Object.fromEntries(Object.entries(moves).map(([k, v]) => [k, Math.round(v.pct * 100) / 100])), made: rows.length, added: fresh.length, errors };
  fs.writeFileSync(path.join(ROOT, 'data', 'indirect', 'status.json'), JSON.stringify(status, null, 1));
  return status;
}

module.exports = { make, run };

if (require.main === module) {
  if (process.argv.includes('--loop')) {
    (async () => {
      for (;;) {
        const t = Date.now(); const d = new Date(t + IST), m = d.getUTCHours() * 60 + d.getUTCMinutes(), wd = d.getUTCDay();
        if (wd >= 1 && wd <= 5 && m >= 450 && m <= 930) {   /* 07:30-15:30 (owner 27-11) */ try { console.log(JSON.stringify(await run())); } catch (e) { console.log('error', e.message); } }
        else if (m > 930) break;
        await new Promise((r) => setTimeout(r, 15 * 60e3));
      }
    })();
  } else run().then((s) => console.log(JSON.stringify(s))).catch((e) => { console.error(e.message); process.exit(1); });
}
