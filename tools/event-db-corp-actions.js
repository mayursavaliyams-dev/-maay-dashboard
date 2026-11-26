'use strict';
/**
 * tools/event-db-corp-actions.js — NSE corporate actions into the F&O event database (owner 26-11 "all add karo", repo research step 2).
 *
 *   node tools/event-db-corp-actions.js fetch [from=2014-09-01] [to=today]
 *       NSE public JSON https://www.nseindia.in/api/corporates-corporateActions?index=equities&from_date=..&to_date=.. in 85-day
 *       chunks (server cap ~90 days). Host .in, cookieless: measured 26-11 (and 16-11 in tools/filing-archive-12y.js) that
 *       www.nseindia.com 301s this API to www.nseindia.in and its fetch dies with ERR_HTTP2_STREAM_ERROR. >= 2.5 s between calls, 3 tries with
 *       backoff. Each chunk's raw JSON is cached at data/events/corp-actions-raw/nse_<from>_<to>.json and NEVER fetched again,
 *       except the last chunk when it reaches today (still open). No Dhan, no AI, no login.
 *   node tools/event-db-corp-actions.js load [--dry-run] [--all-kinds]
 *       parse the cached chunks (event-db/corp-actions.js, a port of tej-bazaar's parser) and add rows to corporate_action for
 *       symbols already in the database. Raw prices are never rewritten. Existing rows are never changed (INSERT OR IGNORE).
 *       Loaded by default (they make raw closes non-comparable, so the study must see them):
 *         split, bonus (price_factor = ratio factor), demerger (price_factor NULL = needs review),
 *         dividend only when cash >= 2 % of the previous close (price_factor = (prev - cash) / prev).
 *       --all-kinds also loads small dividends, rights, buyback, merger, agm, other (factor 1.0) — NOT the default, because the
 *       study treats every unreviewed corporate_action row inside an event window as "not comparable".
 *       A consistent snapshot (VACUUM INTO) is written next to the db before the first write: events.db.bak-pre-corpactions-<day>.
 *   node tools/event-db-corp-actions.js gaps
 *       for every SUSPECT_RAW_GAP row: is there a split / bonus / demerger on that symbol and ex-date, and does
 *       close / prevClose agree with the factor within ±15 %? Report only (the suspect rows are not changed).
 * Database: env EVENT_DB_FILE, else data/events/events.db.
 */
const fs = require('fs');
const path = require('path');
const dbm = require('../event-db/db');
const CA = require('../event-db/corp-actions');

const ROOT = path.join(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'events', 'corp-actions-raw');
const API = 'https://www.nseindia.in/api/corporates-corporateActions';
const CHUNK_DAYS = 85;
const PAUSE_MS = 2500;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const DIV_MIN_DROP = 0.02;
const GAP_TOL = 0.15;

const [cmd, ...rest] = process.argv.slice(2);
const has = (f) => rest.includes(f);
const pos = rest.filter((x) => !x.startsWith('--'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (d) => d.toISOString().slice(0, 10);
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const ddmmyyyy = (s) => `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}`;
const compact = (s) => s.replace(/-/g, '');

function chunks(from, to) {
  const out = [];
  for (let a = new Date(from + 'T00:00:00Z'); iso(a) <= to;) {
    const b = new Date(a.getTime() + (CHUNK_DAYS - 1) * 864e5);
    const e = iso(b) > to ? to : iso(b);
    out.push([iso(a), e]);
    a = new Date(Date.parse(e + 'T00:00:00Z') + 864e5);
  }
  return out;
}

async function getChunk(from, to, calls) {
  const url = `${API}?index=equities&from_date=${ddmmyyyy(from)}&to_date=${ddmmyyyy(to)}`;
  let last = null;
  for (let a = 0; a < 3; a++) {
    if (a) await sleep(PAUSE_MS * (a + 1));
    try {
      calls.n++;
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9',
        Referer: 'https://www.nseindia.in/companies-listing/corporate-filings-actions' }, signal: AbortSignal.timeout(30000) });
      const body = await r.text();
      if (!r.ok) { last = `HTTP ${r.status}`; continue; }
      const j = JSON.parse(body);
      const list = Array.isArray(j) ? j : Array.isArray(j && j.data) ? j.data : null;
      if (!list) { last = 'not a JSON list'; continue; }
      return list;
    } catch (e) { last = e.message; }
  }
  throw new Error(`${from}..${to}: ${last}`);
}

async function fetchAll() {
  const from = pos[0] || '2014-09-01', to = pos[1] || istToday();
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const list = chunks(from, to), today = istToday();
  const calls = { n: 0 }; const out = { chunks: list.length, cached: 0, fetched: 0, records: 0, failed: [] };
  for (const [a, b] of list) {
    const file = path.join(RAW_DIR, `nse_${compact(a)}_${compact(b)}.json`);
    if (fs.existsSync(file) && b < today) { out.cached++; continue; }
    try {
      const recs = await getChunk(a, b, calls);
      const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(recs)); fs.renameSync(tmp, file);
      out.fetched++; out.records += recs.length;
      console.log(`  ${a}..${b}  ${recs.length} records`);
    } catch (e) { out.failed.push(e.message); console.log('  FAILED ' + e.message); }
    await sleep(PAUSE_MS);
  }
  out.nseCalls = calls.n;
  return out;
}

function cachedRecords() {
  if (!fs.existsSync(RAW_DIR)) return [];
  const all = [];
  for (const f of fs.readdirSync(RAW_DIR).filter((x) => /^nse_\d{8}_\d{8}\.json$/.test(x)).sort()) {
    for (const r of JSON.parse(fs.readFileSync(path.join(RAW_DIR, f), 'utf8'))) all.push({ r, file: f });
  }
  return all;
}

/* NSE's API names every action by TODAY's symbol (CADILAHC's 2015 split comes back as ZYDUSLIFE). Prices in the db are stored
   under the symbol NSE used THAT day, so walk bt-data/nse-symbolchange.csv (OLD,NEW,effective) backwards to the symbol held on
   the ex-date. */
const MON3 = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
function symbolChanges() {
  const byNew = new Map(); const file = path.join(ROOT, 'bt-data', 'nse-symbolchange.csv');
  if (!fs.existsSync(file)) return byNew;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(1)) {
    const c = line.split(','); if (c.length < 4) continue;
    const oldS = c[c.length - 3].trim().toUpperCase(), newS = c[c.length - 2].trim().toUpperCase();
    const m = /^(\d{2})-([A-Z]{3})-(\d{4})$/.exec(c[c.length - 1].trim().toUpperCase());
    if (!oldS || !newS || !m || !MON3[m[2]]) continue;
    if (!byNew.has(newS)) byNew.set(newS, []);
    byNew.get(newS).push({ old: oldS, eff: `${m[3]}-${MON3[m[2]]}-${m[1]}` });
  }
  return byNew;
}
function symbolOn(byNew, sym, day) {
  let s = sym.toUpperCase();
  for (let hop = 0; hop < 6; hop++) {
    const ch = (byNew.get(s) || []).filter((x) => x.eff > day).sort((a, b) => a.eff < b.eff ? -1 : 1)[0];   // renamed AFTER the ex-date
    if (!ch) return s; s = ch.old;
  }
  return s;
}
const SCHEME = /scheme of arrangement|demerg|capital reduction|reduction of capital/i;

function load() {
  const dry = has('--dry-run'), allKinds = has('--all-kinds');
  const db = dbm.open(dbm.DEFAULT_FILE, { readOnly: dry });
  const sym = new Map(db.prepare('SELECT symbol_id, nse_symbol FROM symbol').all().map((x) => [x.nse_symbol, x.symbol_id]));
  const prevClose = db.prepare('SELECT close FROM price_daily WHERE symbol_id = ? AND trade_date < ? ORDER BY trade_date DESC LIMIT 1');
  const exists = db.prepare('SELECT 1 AS x FROM corporate_action WHERE symbol_id = ? AND ex_date = ? AND kind = ?');
  const out = { records: 0, parsed: 0, byType: {}, inDb: 0, notInDb: 0, candidates: 0, skippedByPolicy: {}, inserted: 0, alreadyThere: 0, dryRun: dry, allKinds };
  const seen = new Set(), rows = [], byNew = symbolChanges(); out.renamedResolved = 0;
  for (const { r, file } of cachedRecords()) {
    out.records++;
    for (const a of CA.parseNseRecord(r)) {
      const key = [a.symbol, a.exDate, a.type, a.rawSubject].join('|');
      if (seen.has(key)) continue; seen.add(key);                       // overlapping chunk edges / repeated records
      out.parsed++; out.byType[a.type] = (out.byType[a.type] || 0) + 1;
      const held = symbolOn(byNew, a.symbol, a.exDate);
      const sid = sym.get(held) || sym.get(a.symbol.toUpperCase());
      if (sid && held !== a.symbol.toUpperCase() && sym.get(held)) out.renamedResolved++;
      if (!sid) { out.notInDb++; continue; }
      out.inDb++;
      const pc = CA.needsPrevClose(a) ? (prevClose.get(sid, a.exDate) || {}).close ?? null : null;
      let factor = CA.computeFactor(a, pc);
      let load = allKinds;
      if (a.type === 'split' || a.type === 'bonus') load = true;
      if (a.type === 'demerger') { load = true; factor = null; }
      if (a.type === 'other' && SCHEME.test(a.rawSubject)) { load = true; factor = null; }   // a scheme / capital reduction moves the raw price; factor unknown
      if (a.type === 'dividend' && pc && factor < 1 - DIV_MIN_DROP) load = true;
      if (!load) { out.skippedByPolicy[a.type] = (out.skippedByPolicy[a.type] || 0) + 1; continue; }
      out.candidates++;
      rows.push({ sid, sym: held, exDate: a.exDate, kind: a.type, text: a.rawSubject, factor, url: `${API}?index=equities (cached ${file})` });
    }
  }
  /* two lines for one symbol/day/kind (e.g. two dividend announcements): keep one row, multiply the factors */
  const merged = new Map();
  for (const x of rows) {
    const k = `${x.sid}|${x.exDate}|${x.kind}`; const m = merged.get(k);
    if (!m) merged.set(k, { ...x }); else { m.text += ' || ' + x.text; m.factor = m.factor == null || x.factor == null ? null : m.factor * x.factor; }
  }
  if (dry) {
    for (const x of merged.values()) { if (exists.get(x.sid, x.exDate, x.kind)) out.alreadyThere++; else out.inserted++; }
    out.note = 'dry run: "inserted" = would insert';
    db.close(); return out;
  }
  const bak = dbm.DEFAULT_FILE + `.bak-pre-corpactions-${compact(istToday())}`;
  if (!fs.existsSync(bak)) { db.exec(`VACUUM INTO '${bak.replace(/'/g, "''")}'`); out.backup = bak; } else out.backup = bak + ' (already existed, kept)';
  const ins = db.prepare('INSERT OR IGNORE INTO corporate_action (symbol_id, ex_date, kind, ratio_text, price_factor, reviewed, source_url) VALUES (?, ?, ?, ?, ?, 0, ?)');
  dbm.tx(db, () => { for (const x of merged.values()) { const r = ins.run(x.sid, x.exDate, x.kind, x.text.slice(0, 1000), x.factor, x.url); if (r.changes) out.inserted++; else out.alreadyThere++; } });
  out.byKindInDb = db.prepare("SELECT kind, COUNT(*) AS n FROM corporate_action GROUP BY kind ORDER BY n DESC").all().map((x) => `${x.kind} ${x.n}`);
  db.close(); return out;
}

function gaps() {
  const db = dbm.open(dbm.DEFAULT_FILE, { readOnly: true });
  const sus = db.prepare(`SELECT c.symbol_id, s.nse_symbol AS sym, c.ex_date, p.close, p.prev_close FROM corporate_action c JOIN symbol s USING (symbol_id)
    LEFT JOIN price_daily p ON p.symbol_id = c.symbol_id AND p.trade_date = c.ex_date WHERE c.kind = 'SUSPECT_RAW_GAP' ORDER BY c.ex_date`).all();
  const acts = db.prepare(`SELECT kind, price_factor, ratio_text, ex_date FROM corporate_action WHERE symbol_id = ? AND kind IN ('split','bonus','demerger','dividend','other')
    AND ex_date BETWEEN date(?, '-4 day') AND ? ORDER BY ex_date DESC`);
  const out = { suspects: sus.length, explained: [], demergerMatched: [], factorMismatch: [], unexplained: [] };
  for (const s of sus) {
    const ratio = s.prev_close > 0 ? s.close / s.prev_close : null;
    const a = acts.all(s.symbol_id, s.ex_date, s.ex_date);
    const row = { sym: s.sym, date: s.ex_date, ratio: ratio == null ? null : +ratio.toFixed(4) };
    let ok = a.find((x) => x.price_factor && ratio && Math.abs(ratio / x.price_factor - 1) <= GAP_TOL);
    if (!ok && ratio) {   /* a split and a bonus on the same ex-date (BAJFINANCE 2025: split 2->1 + bonus 4:1) multiply */
      const byDay = new Map(); for (const x of a) if ((x.kind === 'split' || x.kind === 'bonus') && x.price_factor) byDay.set(x.ex_date, (byDay.get(x.ex_date) || 1) * x.price_factor);
      for (const [d, fct] of byDay) if (Math.abs(ratio / fct - 1) <= GAP_TOL) { ok = { kind: 'split+bonus', ex_date: d, price_factor: fct }; break; }
    }
    if (ok) { out.explained.push({ ...row, kind: ok.kind, exDate: ok.ex_date, factor: +ok.price_factor.toFixed(4) }); continue; }
    const dm = a.find((x) => x.kind === 'demerger' || x.kind === 'other');
    if (dm) { out.demergerMatched.push({ ...row, exDate: dm.ex_date, text: dm.ratio_text.slice(0, 90) }); continue; }
    const any = a.find((x) => x.kind === 'split' || x.kind === 'bonus');
    if (any) { out.factorMismatch.push({ ...row, kind: any.kind, factor: any.price_factor, text: any.ratio_text.slice(0, 90) }); continue; }
    out.unexplained.push(row);
  }
  db.close();
  return { suspects: out.suspects, explained: out.explained.length, demergerMatched: out.demergerMatched.length, factorMismatch: out.factorMismatch.length,
    unexplained: out.unexplained.length, examples: { explained: out.explained.slice(0, 8), demerger: out.demergerMatched.slice(0, 5), mismatch: out.factorMismatch.slice(0, 5),
      unexplained: out.unexplained.slice(0, 12) }, unexplainedAll: out.unexplained };
}

(async () => {
  if (cmd === 'fetch') console.log(JSON.stringify(await fetchAll(), null, 1));
  else if (cmd === 'load') console.log(JSON.stringify(load(), null, 1));
  else if (cmd === 'gaps') { const g = gaps(); if (!has('--all')) delete g.unexplainedAll; console.log(JSON.stringify(g, null, 1)); }
  else console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
