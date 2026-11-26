#!/usr/bin/env node
'use strict';
/**
 * tools/nse-daily-archives.js — three NSE public daily archives (repo research 26-11-2026, idea from indian-market-data's
 * registry; written fresh in Node). Files are stored AS PUBLISHED, one request at a time, >= --pause ms apart (default 1500),
 * resume-safe: a stored file or a recorded absent answer is never asked again (absent.json per kind). Nothing is deleted.
 *
 *   pr          PR{ddmmyy}.zip  (archives/equities/bhavcopy/pr)  → bt-data/nse-pr/<yyyymmdd>/ : the zip + bc*.csv (corporate
 *               actions: record / ex date, purpose), an*.txt (announcements), bm*.txt (board meetings)
 *   focontract  NSE_FO_contract_{ddmmyyyy}.csv.gz (content/fo)     → bt-data/nse-fo-contract/  (lot size / expiry / strike master)
 *   secfull     sec_bhavdata_full_{ddmmyyyy}.csv (products/content) → bt-data/sec-bhav-full/    (delivery qty and % per stock)
 *
 *   node tools/nse-daily-archives.js fetch --kinds pr,secfull --days 60 [--to YYYY-MM-DD] [--pause 1500]
 *   node tools/nse-daily-archives.js fetch --kinds focontract --from 2026-11-26 --to 2026-11-26
 *   node tools/nse-daily-archives.js lots-check [--day YYYY-MM-DD]     contract-master lot sizes vs the bot's lot files (REPORT ONLY)
 *   node tools/nse-daily-archives.js pr-import [--dry-run]              PR bc rows → event-db corporate_action (same policy as
 *                                                                       tools/event-db-corp-actions.js; INSERT OR IGNORE)
 *   node tools/nse-daily-archives.js delivery SYMBOL [--days 20]        delivery % history from the held secfull files
 * 0 Dhan calls, 0 AI calls. Board meetings (bm) and announcements (an) are stored and counted, NOT imported as events:
 * the event study already imports NSE filings (data/nse-filings) and thousands of intimations would flood its windows.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const { readZipEntries } = require('./nse-zip');

const ROOT = path.join(__dirname, '..');
const DIRS = { pr: path.join(ROOT, 'bt-data', 'nse-pr'), focontract: path.join(ROOT, 'bt-data', 'nse-fo-contract'), secfull: path.join(ROOT, 'bt-data', 'sec-bhav-full') };
const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://www.nseindia.com/' };
const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const istToday = () => new Date(Date.now() + 19800e3).toISOString().slice(0, 10);

function url(kind, d) {
  const [Y, M, D] = d.split('-');
  if (kind === 'pr') return `https://nsearchives.nseindia.com/archives/equities/bhavcopy/pr/PR${D}${M}${Y.slice(2)}.zip`;
  if (kind === 'focontract') return `https://nsearchives.nseindia.com/content/fo/NSE_FO_contract_${D}${M}${Y}.csv.gz`;
  if (kind === 'secfull') return `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${D}${M}${Y}.csv`;
  throw new Error('unknown kind ' + kind);
}
const storedName = (kind, d) => (kind === 'pr' ? path.join(d.replace(/-/g, ''), path.basename(url(kind, d))) : path.basename(url(kind, d)));

/* trading days: the bot's NSE calendar for covered years, weekdays otherwise (an absent file is then recorded, not guessed) */
let CAL = null; try { CAL = require('../market-calendar'); } catch (_) { CAL = null; }
function tradingDays({ from, to, days }) {
  const out = []; const end = new Date((to || istToday()) + 'T00:00:00Z');
  const ok = (iso, w) => w !== 0 && w !== 6 && !(CAL && CAL.isHoliday(iso));
  if (days) { for (const d = new Date(end); out.length < days; d.setUTCDate(d.getUTCDate() - 1)) { const iso = d.toISOString().slice(0, 10); if (ok(iso, d.getUTCDay())) out.unshift(iso); } return out; }
  for (const d = new Date(from + 'T00:00:00Z'); d <= end; d.setUTCDate(d.getUTCDate() + 1)) { const iso = d.toISOString().slice(0, 10); if (ok(iso, d.getUTCDay())) out.push(iso); }
  return out;
}

function get(u) {
  return new Promise((resolve) => {
    const req = https.get(u, { headers: H, timeout: 45000 }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
  });
}
const absentFile = (kind) => path.join(DIRS[kind], 'absent.json');
const loadJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return d; } };
function writeAtomic(f, data) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', data); fs.renameSync(f + '.tmp', f); }

/** pr zip → bc / an / bm members written beside it */
function extractPr(zipFile) {
  const dir = path.dirname(zipFile); const got = [];
  for (const e of readZipEntries(fs.readFileSync(zipFile))) {
    if (!/^(bc|an|bm)\d{8}\.(csv|txt)$/i.test(e.name)) continue;
    const f = path.join(dir, e.name.toLowerCase());
    if (!fs.existsSync(f)) writeAtomic(f, e.data);
    got.push(e.name.toLowerCase());
  }
  return got;
}

async function fetchKinds() {
  const kinds = String(opt('--kinds', 'pr,secfull')).split(',');
  const pause = Number(opt('--pause', 1500));
  const days = opt('--days') ? tradingDays({ days: Number(opt('--days')), to: opt('--to') }) : tradingDays({ from: opt('--from', istToday()), to: opt('--to') });
  const tally = { calls: 0, stored: 0, cached: 0, absent: 0, absentKnown: 0, errors: 0, byKind: {} };
  for (const kind of kinds) {
    if (!DIRS[kind]) throw new Error('unknown kind ' + kind);
    const absent = loadJson(absentFile(kind), {}); const k = (tally.byKind[kind] = { stored: 0, cached: 0, absent: 0 });
    for (const d of days) {
      const f = path.join(DIRS[kind], storedName(kind, d));
      if (fs.existsSync(f)) { tally.cached++; k.cached++; if (kind === 'pr') extractPr(f); continue; }
      if (absent[d]) { tally.absentKnown++; continue; }
      let r = null;
      for (let a = 0; a < 3; a++) {
        tally.calls++; r = await get(url(kind, d));
        if (r.status === 200 || r.status === 404) break;
        await sleep(pause * (a + 2));
      }
      if (r.status === 200 && r.body.length > 0) {
        writeAtomic(f, r.body); tally.stored++; k.stored++;
        if (kind === 'pr') { try { extractPr(f); } catch (e) { tally.errors++; console.error(`[pr] ${d} not a readable zip: ${e.message}`); } }
      } else if (r.status === 404) { absent[d] = { status: 404, at: new Date().toISOString() }; writeAtomic(absentFile(kind), JSON.stringify(absent)); tally.absent++; k.absent++; }
      else { tally.errors++; console.error(`[${kind}] ${d} HTTP ${r.status} ${r.error || ''} — will be asked again next run`); }
      await sleep(pause);
    }
  }
  writeAtomic(path.join(ROOT, 'bt-data', 'nse-daily-archives-manifest.json'), JSON.stringify({ at: new Date().toISOString(), days: [days[0], days[days.length - 1]], n: days.length, kinds, tally }, null, 2));
  return { days: days.length, range: [days[0], days[days.length - 1]], ...tally };
}

/* ── lot sizes: NSE contract master vs the bot's held lot files ─────────────────────────────────────────────── */
function epoch1980ToIso(s) { const n = Number(s); return Number.isFinite(n) && n > 0 ? new Date((n + 315532800) * 1000 + 19800e3).toISOString().slice(0, 10) : null; }
function parseContractMaster(text) {
  const lines = text.split(/\r?\n/); const h = lines[0].split(','); const I = (n) => h.indexOf(n);
  const ci = I('StockNm'), cs = I('TckrSymb'), cx = I('XpryDt'), cl = I('MinLot'), ca = I('AsstCd');
  const rows = [];
  for (const l of lines.slice(1)) {
    const c = l.split(','); if (c.length < 10) continue;
    rows.push({ instrument: c[2], symbol: c[cs], expiry: epoch1980ToIso(c[cx]), lot: Number(c[cl]), name: c[ci], asset: ca >= 0 ? c[ca] : null });
  }
  return rows;
}
/** per symbol + expiry month: the lot NSE lists for stock futures/options */
function contractLots(rows) {
  const out = new Map();
  for (const r of rows) {
    if (r.instrument !== 'OPTSTK' && r.instrument !== 'FUTSTK') continue;
    if (!r.expiry || !(r.lot > 0)) continue;
    const k = `${r.symbol}|${r.expiry.slice(0, 7)}`; const s = out.get(k) || new Set(); s.add(r.lot); out.set(k, s);
  }
  return out;
}
function botLotSources() {
  const src = [];
  /* 1. static NSE market-lots file the UI page uses (keys "OCT-26" / "NOV-26" / "DEC-26") */
  const f1 = fs.readdirSync(path.join(ROOT, 'public')).filter((x) => /^fo-lots-\d+-\d{8}\.json$/.test(x)).sort().pop();
  if (f1) {
    const j = loadJson(path.join(ROOT, 'public', f1), {}); const m = new Map();
    const monOf = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
    for (const s of j.stocks || []) for (const [k, v] of Object.entries(s)) { const mm = /^([A-Z]{3})-(\d{2})$/.exec(k); if (mm && v > 0) m.set(`${s.symbol}|20${mm[2]}-${monOf[mm[1]]}`, Number(v)); }
    src.push({ name: `public/${f1}`, lots: m });
  }
  /* 2. Dhan instrument master LOT_SIZE (what the bot sizes contracts with) */
  const f2 = path.join(ROOT, 'data', 'dhan', 'api-scrip-master-detailed.csv');
  if (fs.existsSync(f2)) {
    const lines = fs.readFileSync(f2, 'utf8').split('\n'); const h = lines[0].split(','); const I = (n) => h.indexOf(n);
    const E = I('EXCH_ID'), INS = I('INSTRUMENT'), U = I('UNDERLYING_SYMBOL'), X = I('SM_EXPIRY_DATE'), L = I('LOT_SIZE'); const m = new Map();
    for (const l of lines.slice(1)) { const c = l.split(','); if (c[E] !== 'NSE' || (c[INS] !== 'OPTSTK' && c[INS] !== 'FUTSTK')) continue; const lot = Number(c[L]); if (lot > 0) m.set(`${c[U]}|${String(c[X]).slice(0, 7)}`, lot); }
    src.push({ name: 'data/dhan/api-scrip-master-detailed.csv (LOT_SIZE)', lots: m, at: fs.statSync(f2).mtime.toISOString().slice(0, 10) });
  }
  return src;
}
function lotsCheck() {
  const dir = DIRS.focontract;
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^NSE_FO_contract_\d{8}\.csv\.gz$/.test(x)) : [];
  const want = opt('--day'); const pick = want ? `NSE_FO_contract_${want.slice(8, 10)}${want.slice(5, 7)}${want.slice(0, 4)}.csv.gz` : files.sort((a, b) => a.slice(-15, -11) + a.slice(-17, -15) + a.slice(-19, -17) < b.slice(-15, -11) + b.slice(-17, -15) + b.slice(-19, -17) ? -1 : 1).pop();
  if (!pick || !fs.existsSync(path.join(dir, pick))) return { ok: false, error: 'no contract master held — run: fetch --kinds focontract' };
  const nse = contractLots(parseContractMaster(zlib.gunzipSync(fs.readFileSync(path.join(dir, pick))).toString('utf8')));
  const out = { ok: true, file: pick, nseKeys: nse.size, sources: [] };
  for (const s of botLotSources()) {
    const mism = [], missing = []; let compared = 0;
    for (const [k, lots] of nse) {
      const b = s.lots.get(k); if (b == null) { missing.push(k); continue; }
      compared++; if (!lots.has(b)) mism.push({ key: k, nse: [...lots].join('/'), bot: b });
    }
    out.sources.push({ source: s.name, asOf: s.at || null, compared, mismatches: mism.length, top: mism.slice(0, 15), notInBot: missing.length });
  }
  return out;
}

/* ── PR bc → event-db corporate_action ────────────────────────────────────────────────────────────────────── */
const DIV_MIN_DROP = 0.02;
const SCHEME = /scheme of arrangement|demerg|capital reduction|reduction of capital/i;
const EQ_SERIES = new Set(['EQ', 'BE', 'BZ', 'SM', 'ST']);
function parseBc(text) {
  const lines = text.split(/\r?\n/); const h = lines[0].split(',').map((x) => x.trim()); const I = (n) => h.indexOf(n);
  const rows = [];
  for (const l of lines.slice(1)) {
    if (!l.trim()) continue;
    /* PURPOSE is the last column and may contain commas */
    const c = l.split(','); const fixed = c.slice(0, h.length - 1); const purpose = c.slice(h.length - 1).join(',').trim();
    rows.push({ series: (fixed[I('SERIES')] || '').trim(), symbol: (fixed[I('SYMBOL')] || '').trim(), recordDate: (fixed[I('RECORD_DT')] || '').trim() || null,
      exDate: (fixed[I('EX_DT')] || '').trim() || null, purpose });
  }
  return rows;
}
const dmyMon = (iso) => `${iso.slice(8, 10)}-${MON3[Number(iso.slice(5, 7)) - 1]}-${iso.slice(0, 4)}`;
function prImport() {
  const dry = args.includes('--dry-run');
  const dbm = require('../event-db/db'); const CA = require('../event-db/corp-actions');
  const db = dbm.open(dbm.DEFAULT_FILE, { readOnly: dry });
  const sym = new Map(db.prepare('SELECT symbol_id, nse_symbol FROM symbol').all().map((x) => [x.nse_symbol, x.symbol_id]));
  const prevClose = db.prepare('SELECT close FROM price_daily WHERE symbol_id = ? AND trade_date < ? ORDER BY trade_date DESC LIMIT 1');
  const exists = db.prepare('SELECT 1 AS x FROM corporate_action WHERE symbol_id = ? AND ex_date = ? AND kind = ?');
  const out = { files: 0, rows: 0, equity: 0, parsed: 0, byType: {}, inDb: 0, candidates: 0, inserted: 0, alreadyThere: 0, skippedByPolicy: {}, dryRun: dry };
  const seen = new Set(), rows = [];
  const dir = DIRS.pr; const days = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^\d{8}$/.test(x)).sort() : [];
  for (const d of days) {
    const f = fs.readdirSync(path.join(dir, d)).find((x) => /^bc\d{8}\.csv$/.test(x)); if (!f) continue;
    out.files++;
    for (const b of parseBc(fs.readFileSync(path.join(dir, d, f), 'utf8'))) {
      out.rows++; if (!EQ_SERIES.has(b.series) || !/^\d{4}-\d{2}-\d{2}$/.test(b.exDate || '')) continue;
      out.equity++;
      for (const a of CA.parseNseRecord({ symbol: b.symbol, series: b.series, subject: b.purpose, exDate: dmyMon(b.exDate), recDate: b.recordDate && /^\d{4}-/.test(b.recordDate) ? dmyMon(b.recordDate) : null })) {
        const key = [a.symbol, a.exDate, a.type, a.rawSubject].join('|'); if (seen.has(key)) continue; seen.add(key);
        out.parsed++; out.byType[a.type] = (out.byType[a.type] || 0) + 1;
        const sid = sym.get(a.symbol.toUpperCase()); if (!sid) continue; out.inDb++;
        const pc = CA.needsPrevClose(a) ? (prevClose.get(sid, a.exDate) || {}).close ?? null : null;
        let factor = CA.computeFactor(a, pc), load = false;
        if (a.type === 'split' || a.type === 'bonus') load = true;
        if (a.type === 'demerger') { load = true; factor = null; }
        if (a.type === 'other' && SCHEME.test(a.rawSubject)) { load = true; factor = null; }
        if (a.type === 'dividend' && pc && factor < 1 - DIV_MIN_DROP) load = true;
        if (!load) { out.skippedByPolicy[a.type] = (out.skippedByPolicy[a.type] || 0) + 1; continue; }
        out.candidates++;
        rows.push({ sid, exDate: a.exDate, kind: a.type, text: a.rawSubject, factor, url: url('pr', `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`) });
      }
    }
  }
  if (dry) { for (const x of rows) { if (exists.get(x.sid, x.exDate, x.kind)) out.alreadyThere++; else out.inserted++; } out.note = 'dry run: "inserted" = would insert'; db.close(); return out; }
  const bak = dbm.DEFAULT_FILE + `.bak-pre-pr-bc-${istToday().replace(/-/g, '')}`;
  if (!fs.existsSync(bak)) { db.exec(`VACUUM INTO '${bak.replace(/'/g, "''")}'`); out.backup = bak; } else out.backup = bak + ' (already existed, kept)';
  const ins = db.prepare('INSERT OR IGNORE INTO corporate_action (symbol_id, ex_date, kind, ratio_text, price_factor, reviewed, source_url) VALUES (?, ?, ?, ?, ?, 0, ?)');
  dbm.tx(db, () => { for (const x of rows) { const r = ins.run(x.sid, x.exDate, x.kind, x.text.slice(0, 1000), x.factor, x.url); if (r.changes) out.inserted++; else out.alreadyThere++; } });
  db.close(); return out;
}

/* ── delivery % from held secfull files ───────────────────────────────────────────────────────────────────── */
function parseSecFull(text) {
  const lines = text.split(/\r?\n/); const h = lines[0].split(',').map((x) => x.trim()); const I = (n) => h.indexOf(n);
  const rows = [];
  for (const l of lines.slice(1)) {
    const c = l.split(',').map((x) => x.trim()); if (c.length < h.length) continue;
    const n = (v) => (v === '-' || v === '' ? null : Number(v));
    rows.push({ symbol: c[I('SYMBOL')], series: c[I('SERIES')], date: c[I('DATE1')], close: n(c[I('CLOSE_PRICE')]), qty: n(c[I('TTL_TRD_QNTY')]), delivQty: n(c[I('DELIV_QTY')]), delivPct: n(c[I('DELIV_PER')]) });
  }
  return rows;
}
function delivery(symbol) {
  const dir = DIRS.secfull; const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^sec_bhavdata_full_\d{8}\.csv$/.test(x)) : [];
  const key = (f) => f.slice(-8 - 4, -4).replace(/(\d{2})(\d{2})(\d{4})/, '$3$2$1');
  files.sort((a, b) => (key(a) < key(b) ? -1 : 1));
  const out = [];
  for (const f of files.slice(-Number(opt('--days', 20)))) {
    const r = parseSecFull(fs.readFileSync(path.join(dir, f), 'utf8')).find((x) => x.symbol === symbol.toUpperCase() && x.series === 'EQ');
    out.push(r || { date: key(f), missing: true });
  }
  return out;
}

if (require.main === module) {
  const cmd = args[0];
  (async () => {
    if (cmd === 'fetch') console.log(JSON.stringify(await fetchKinds(), null, 1));
    else if (cmd === 'lots-check') console.log(JSON.stringify(lotsCheck(), null, 1));
    else if (cmd === 'pr-import') console.log(JSON.stringify(prImport(), null, 1));
    else if (cmd === 'delivery' && args[1]) for (const r of delivery(args[1])) console.log(r.missing ? `${r.date} —` : `${r.date}  close ${r.close}  qty ${r.qty}  deliv ${r.delivQty} (${r.delivPct}%)`);
    else { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 22).join('\n')); process.exit(cmd ? 1 : 0); }
  })().catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { url, tradingDays, parseContractMaster, contractLots, parseBc, parseSecFull, epoch1980ToIso, extractPr };
