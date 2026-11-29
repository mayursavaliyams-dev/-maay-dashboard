#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/move8/dhan-events.js — Dhan 1-min data for each >= 8% event (owner 2026-11-28: "dhan na 999 plan thi data lavo").
 * Per event (symbol, T): stock 1-min T-1 .. T+5 (one /v2/charts/intraday call) and the rolling ATM CALL and PUT of the nearest
 * monthly expiry, 1-min, one /v2/charts/rollingoption call per day per side for T .. T+5 (Dhan serves 1 day per call).
 * Every call goes through backtest-s3/dhan-s3.js (S3 door: window / owner-daytime rule, shared counter, call ledger).
 * Resumable: a held file is never fetched again. Out: data-s3/move8/dhan/<SYM>/<T>/{EQ,CE_<d>,PE_<d>}.json.gz
 *   node backtest-s3/move8/dhan-events.js --set news|all [--max N]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const S = require('../dhan-s3.js');
const ROOT = path.join(__dirname, '..', '..');
const D = path.join(ROOT, 'data-s3', 'move8');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const SET = opt('--set', 'news'), MAX = Number(opt('--max', 0));
const plus1 = (d) => new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10);
const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), 'utf8')).map;
let EXTRA = {}; try { EXTRA = JSON.parse(fs.readFileSync(path.join(D, 'extra-ids.json'), 'utf8')).ids || {}; } catch (_) { /* optional */ }
// current F&O map first; else Dhan scrip-master NSE_EQ id (symbols no longer F&O, renamed via NSE symbol changes) — data-s3/move8/extra-ids.json
const secId = (sym) => (map[sym] && map[sym].equity && map[sym].equity.securityId) ? String(map[sym].equity.securityId) : (EXTRA[sym] ? String(EXTRA[sym]) : null);
const held = (f) => { try { return fs.statSync(f).size > 20; } catch (_) { return false; } };
const save = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(o))); };
function pack(d) {
  if (!d || !Array.isArray(d.timestamp)) return { bars: 0 };
  return { bars: d.timestamp.length, t: d.timestamp, o: d.open, h: d.high, l: d.low, c: d.close, v: d.volume, oi: d.oi || d.open_interest, iv: d.iv, spot: d.spot, strike: d.strike };
}
async function main() {
  const jobs = JSON.parse(fs.readFileSync(path.join(D, `dhan-jobs-${SET}.json`), 'utf8'));
  S.init(`move8-${SET}`, { gapMs: 300 });
  const st = { events: 0, calls: 0, ok: 0, empty: 0, fail: 0, noId: [], stopped: null };
  const logf = path.join(D, `dhan-${SET}-log.jsonl`);
  const log = (o) => fs.appendFileSync(logf, JSON.stringify({ at: new Date().toISOString(), ...o }) + '\n');
  for (const j of jobs) {
    if (MAX && st.events >= MAX) break;
    const id = secId(j.sym); if (!id) { st.noId.push(j.sym); log({ sym: j.sym, T: j.T, status: 'NO_SECURITY_ID' }); continue; }
    st.events++;
    const dir = path.join(D, 'dhan', j.sym, j.T);
    const tasks = j.optOnly ? [] : [{ f: path.join(dir, 'EQ.json.gz'), ep: '/v2/charts/intraday', body: { securityId: id, exchangeSegment: 'NSE_EQ', instrument: 'EQUITY', interval: '1', oi: false, fromDate: j.prev, toDate: plus1(j.after.length ? j.after[j.after.length - 1] : j.T) }, side: null }];   // optOnly jobs (controls): only the T-day CE/PE entry bars; exits come from NSE bhav
    for (const d of (j.optOnly ? [j.T] : [j.T, ...j.after])) for (const side of ['CE', 'PE'])
      tasks.push({ f: path.join(dir, `${side}_${d}.json.gz`), ep: '/v2/charts/rollingoption', side,
        body: { securityId: id, exchangeSegment: 'NSE_FNO', instrument: 'OPTSTK', interval: '1', expiryFlag: 'MONTH', expiryCode: 1, strike: 'ATM',
          drvOptionType: side === 'CE' ? 'CALL' : 'PUT', requiredData: ['open', 'high', 'low', 'close', 'volume', 'oi', 'iv', 'spot', 'strike'], fromDate: d, toDate: plus1(d) } });
    for (const t of tasks) {
      if (held(t.f)) continue;
      let r;
      try { r = await S.post(t.ep, t.body, { key: `s3|move8|${j.sym}|${path.basename(t.f)}|${j.T}`, sym: j.sym }); st.calls++; }
      catch (e) { if (e.code === 'S3_STOP') { st.stopped = e.message; log({ status: 'STOP', reason: e.message }); return finish(st); } throw e; }
      if (!r || !r.ok) { st.fail++; log({ sym: j.sym, T: j.T, file: path.basename(t.f), status: 'FAIL', http: r && r.status, err: r && (r.error || '').slice(0, 120) }); continue; }
      const d = t.side ? (r.json && r.json.data && r.json.data[t.side === 'CE' ? 'ce' : 'pe']) : (r.json && (r.json.data || r.json));
      const p = pack(d); save(t.f, { sym: j.sym, T: j.T, request: t.body, fetchedAt: new Date().toISOString(), ...p });
      if (p.bars) st.ok++; else st.empty++;
    }
    if (st.events % 10 === 0) console.log(new Date().toISOString(), 'events', st.events, 'calls', st.calls, 'ok', st.ok, 'empty', st.empty, 'fail', st.fail);
  }
  return finish(st);
}
function finish(st) { st.noId = [...new Set(st.noId)]; console.log('DONE', JSON.stringify(st)); fs.writeFileSync(path.join(D, `dhan-${SET}-status.json`), JSON.stringify({ ...st, at: new Date().toISOString() }, null, 1)); }
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
