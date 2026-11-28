'use strict';
/* tools/nse-positioning.js — T309 (owner 28-11-2026 "task start"): NSE public end-of-day positioning files, 0 Dhan / 0 AI.
 *
 *   participant OI   content/nsccl/fao_participant_oi_DDMMYYYY.csv  Client / DII / FII / Pro long & short contracts
 *                    in index/stock futures and options (what Dhan does not give)
 *   combined OI      archives/nsccl/mwpl/combineoi_DDMMYYYY.zip      per F&O stock: MWPL, OI, future-equivalent OI,
 *                    "No Fresh Positions" = in ban → we compute used % of MWPL and flag NEAR BAN (≥ 80 %)
 *   ban list         archives/fo/sec_ban/fo_secban_DDMMYYYY.csv      securities in ban for that trade date
 * Files are stored as published in bt-data/nse-positioning/<yyyymmdd>/ (an absent answer is recorded, never re-asked
 * the same day); one request at a time, ≥ 1.5 s apart. Output public/nse-positioning.json (gitignored) for
 * /nse-positioning.html. INFO_ONLY.
 *
 *   node tools/nse-positioning.js fetch [--days 20]      fetch missing days (weekdays), then build
 *   node tools/nse-positioning.js build                  rebuild the page snapshot from held files
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const { readZipEntries } = require('./nse-zip');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'bt-data', 'nse-positioning');
const OUT = path.join(ROOT, 'public', 'nse-positioning.json');
const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', Accept: '*/*', Referer: 'https://www.nseindia.in/' };
const NEAR_BAN = 80;
const dmy = (d) => { const [Y, M, D] = d.split('-'); return D + M + Y; };
const URLS = {
  poi: (d) => `https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_${dmy(d)}.csv`,
  coi: (d) => `https://nsearchives.nseindia.com/archives/nsccl/mwpl/combineoi_${dmy(d)}.zip`,
  ban: (d) => `https://nsearchives.nseindia.com/archives/fo/sec_ban/fo_secban_${dmy(d)}.csv`,
};

function get(url) {
  return new Promise((res) => https.get(url, { headers: H, timeout: 30e3 }, (r) => {
    const b = []; r.on('data', (d) => b.push(d)); r.on('end', () => res({ status: r.statusCode, body: Buffer.concat(b) }));
  }).on('error', (e) => res({ status: 0, error: e.message })).on('timeout', function () { this.destroy(new Error('timeout')); }));
}

/* ── parsers (pure) ── */
function parsePoi(text) {
  const L = String(text).split(/\r?\n/).filter((l) => l.trim());
  const hi = L.findIndex((l) => /^Client Type/i.test(l)); if (hi < 0) return null;
  const head = L[hi].split(',').map((h) => h.trim());
  const rows = {};
  for (const l of L.slice(hi + 1)) { const c = l.split(','); const k = c[0].trim(); if (!k) continue; const o = {}; head.slice(1).forEach((h, i) => { o[h] = Number(c[i + 1]); }); rows[k] = o; }
  const asOf = (/as on ([A-Za-z]{3} \d{1,2}, \d{4})/.exec(L[0]) || [])[1] || null;
  return { asOf, rows };
}
function parseCoi(text) {
  const L = String(text).split(/\r?\n/).filter((l) => l.trim()); const out = [];
  for (const l of L.slice(1)) {
    const c = l.split(','); if (c.length < 8) continue;
    const mwpl = Number(c[4]), feoi = Number(c[6]), next = c[7].trim();
    out.push({ sym: c[3].trim(), mwpl, oi: Number(c[5]), feoi, usedPct: mwpl > 0 ? Math.round((feoi / mwpl) * 1000) / 10 : null, ban: /No Fresh/i.test(next), nextLimit: /No Fresh/i.test(next) ? 0 : Number(next) || null });
  }
  return out;
}
function parseBan(text) {
  const L = String(text).split(/\r?\n/).filter((l) => l.trim());
  const date = (/Trade Date (\d{2}-[A-Z]{3}-\d{4})/i.exec(L[0] || '') || [])[1] || null;
  return { date, symbols: L.slice(1).map((l) => (l.split(',')[1] || '').trim()).filter(Boolean) };
}

/** participant summary: net long (long − short) per segment, and day change when the previous day is held */
const SEG = { idxFut: ['Future Index Long', 'Future Index Short'], stkFut: ['Future Stock Long', 'Future Stock Short'],
  idxCall: ['Option Index Call Long', 'Option Index Call Short'], idxPut: ['Option Index Put Long', 'Option Index Put Short'] };
function netOf(row) { const o = {}; for (const [k, [a, b]] of Object.entries(SEG)) o[k] = row ? (row[a] || 0) - (row[b] || 0) : null; return o; }

function held() { try { return fs.readdirSync(DIR).filter((d) => /^\d{8}$/.test(d)).sort(); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } }
const iso = (d8) => `${d8.slice(0, 4)}-${d8.slice(4, 6)}-${d8.slice(6, 8)}`;
function readDay(d8) {
  const dir = path.join(DIR, d8); const r = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f)) : null);
  const poiB = r('poi.csv'), coiB = r('coi.zip'), banB = r('ban.csv');
  let coi = null; if (coiB) { const e = readZipEntries(coiB).find((x) => /\.csv$/i.test(x.name)); if (e) coi = parseCoi((e.data || e.content).toString()); }
  return { day: iso(d8), poi: poiB ? parsePoi(poiB.toString()) : null, coi, ban: banB ? parseBan(banB.toString()) : null };
}

function build() {
  const days = held().map(readDay).filter((x) => x.poi || x.coi);
  if (!days.length) return null;
  const last = days[days.length - 1], prev = days.length > 1 ? days[days.length - 2] : null;
  const parts = ['FII', 'DII', 'Pro', 'Client'].map((p) => {
    const n = netOf(last.poi && last.poi.rows[p]), b = prev && prev.poi ? netOf(prev.poi.rows[p]) : null;
    return { who: p, net: n, chg: b ? Object.fromEntries(Object.keys(n).map((k) => [k, n[k] - b[k]])) : null };
  });
  const prevCoi = new Map(((prev && prev.coi) || []).map((x) => [x.sym, x]));
  const mwpl = (last.coi || []).map((x) => ({ ...x, chgPct: prevCoi.has(x.sym) && prevCoi.get(x.sym).usedPct != null && x.usedPct != null ? Math.round((x.usedPct - prevCoi.get(x.sym).usedPct) * 10) / 10 : null }))
    .sort((a, b) => (b.usedPct || 0) - (a.usedPct || 0));
  const history = days.slice(-20).map((d) => ({ day: d.day, fii: netOf(d.poi && d.poi.rows.FII), client: netOf(d.poi && d.poi.rows.Client), ban: d.coi ? d.coi.filter((x) => x.ban).length : null, near: d.coi ? d.coi.filter((x) => !x.ban && x.usedPct >= NEAR_BAN).length : null }));
  /* the newest ban file held — usually the NEXT session's (it has no poi/coi yet, so it is not in `days`) */
  const banNext = (() => { const nb = held().map(readDay).reverse().find((d) => d.ban); return nb ? nb.ban : null; })();
  const snap = { generatedAt: new Date().toISOString(), day: last.day, prevDay: prev ? prev.day : null, infoOnly: true, nearBanPct: NEAR_BAN,
    source: 'NSE public archives: fao_participant_oi, combineoi (MWPL), fo_secban', participants: parts,
    mwpl: { ban: mwpl.filter((x) => x.ban), near: mwpl.filter((x) => !x.ban && x.usedPct >= NEAR_BAN), top: mwpl.slice(0, 40), count: mwpl.length },
    banList: banNext, history };
  require(path.join(ROOT, 'safe-write.js')).writeJsonSync(OUT, snap);
  return { day: snap.day, ban: snap.mwpl.ban.length, near: snap.mwpl.near.length, days: days.length };
}

async function fetchDays(n = 20) {
  const now = Date.now(); const want = [];
  for (let i = 0; want.length < n && i < n * 2; i++) { const d = new Date(now + 330 * 60e3 - i * 864e5); const wd = d.getUTCDay(); if (wd >= 1 && wd <= 5) want.push(d.toISOString().slice(0, 10)); }
  let calls = 0, saved = 0;
  for (const d of want.reverse()) {
    const dir = path.join(DIR, d.replace(/-/g, '')); fs.mkdirSync(dir, { recursive: true });
    const absentF = path.join(dir, 'absent.json'); let absent = {}; try { absent = JSON.parse(fs.readFileSync(absentF, 'utf8')); } catch (e) { absent = {}; }
    for (const [k, f] of [['poi', 'poi.csv'], ['coi', 'coi.zip'], ['ban', 'ban.csv']]) {
      if (fs.existsSync(path.join(dir, f)) || absent[k] === new Date(now + 330 * 60e3).toISOString().slice(0, 10)) continue;
      const r = await get(URLS[k](d)); calls++;
      if (r.status === 200 && r.body && r.body.length > 40 && !/<html/i.test(r.body.slice(0, 200).toString())) { fs.writeFileSync(path.join(dir, f), r.body); saved++; }
      else absent[k] = new Date(now + 330 * 60e3).toISOString().slice(0, 10);
      await new Promise((x) => setTimeout(x, 1500));
    }
    fs.writeFileSync(absentF, JSON.stringify(absent));
  }
  /* the NEXT session's ban list is published the evening before (file dated with the next trade date) */
  let nx = new Date(now + 330 * 60e3); do { nx = new Date(nx.getTime() + 864e5); } while (nx.getUTCDay() === 0 || nx.getUTCDay() === 6);
  const nd = nx.toISOString().slice(0, 10), ndir = path.join(DIR, nd.replace(/-/g, ''));
  if (!fs.existsSync(path.join(ndir, 'ban.csv'))) {
    const r = await get(URLS.ban(nd)); calls++;
    if (r.status === 200 && r.body && r.body.length > 20 && !/<html/i.test(r.body.slice(0, 200).toString())) { fs.mkdirSync(ndir, { recursive: true }); fs.writeFileSync(path.join(ndir, 'ban.csv'), r.body); saved++; }
  }
  return { calls, saved, ...(build() || { day: null }) };
}

module.exports = { parsePoi, parseCoi, parseBan, netOf, build, fetchDays };
if (require.main === module) {
  const cmd = process.argv[2] || 'fetch'; const i = process.argv.indexOf('--days');
  (cmd === 'build' ? Promise.resolve(build()) : fetchDays(i > 0 ? Number(process.argv[i + 1]) : 20)).then((r) => console.log(JSON.stringify(r))).catch((e) => { console.error(e.message); process.exit(1); });
}
