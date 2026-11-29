#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/map1y/dhan-index.js — 1-min index + rolling ATM CALL/PUT for every index day with |move| >= 1% in the last year
 * (owner 2026-11-29 "1 year mapping ... index + call + put, both daily and 1-minute"). S3 door only; resumable per file.
 * Index ids from the bot's dhan-history resolver: NIFTY 13, BANKNIFTY 25, FINNIFTY 27, MIDCPNIFTY 442, SENSEX 51 (IDX_I).
 * NIFTY / SENSEX use the WEEK expiry, the others MONTH; SENSEX options on BSE_FNO. Out: data-s3/map1y/dhan/<SYM>/<T>/{IDX,CE,PE}.json.gz
 */
const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const S = require('../dhan-s3.js');
const ROOT = path.join(__dirname, '..', '..'); const D = path.join(ROOT, 'data-s3', 'map1y');
const ID = { NIFTY: '13', BANKNIFTY: '25', FINNIFTY: '27', MIDCPNIFTY: '442', SENSEX: '51' };
const plus1 = (d) => new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10);
const held = (f) => { try { return fs.statSync(f).size > 20; } catch (_) { return false; } };
async function main() {
  const JOBS = process.argv.includes('--jobs') ? process.argv[process.argv.indexOf('--jobs') + 1] : 'dhan-index-jobs.json';
  const jobs = JSON.parse(fs.readFileSync(path.join(D, JOBS), 'utf8'));
  S.init('map1y-index', { gapMs: 300 }); const st = { calls: 0, ok: 0, empty: 0, fail: 0, stopped: null };
  for (const j of jobs) {
    const id = ID[j.sym], dir = path.join(D, 'dhan', j.sym, j.T), bse = j.sym === 'SENSEX';
    const tasks = [['IDX', '/v2/charts/intraday', { securityId: id, exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', oi: false, fromDate: j.T, toDate: plus1(j.T) }, null]];
    for (const side of ['CE', 'PE']) tasks.push([side, '/v2/charts/rollingoption', { securityId: id, exchangeSegment: bse ? 'BSE_FNO' : 'NSE_FNO', instrument: 'OPTIDX', interval: '1',
      expiryFlag: (j.sym === 'NIFTY' || bse) ? 'WEEK' : 'MONTH', expiryCode: 1, strike: 'ATM', drvOptionType: side === 'CE' ? 'CALL' : 'PUT',
      requiredData: ['open', 'high', 'low', 'close', 'volume', 'oi', 'iv', 'spot', 'strike'], fromDate: j.T, toDate: plus1(j.T) }, side]);
    for (const [name, ep, body, side] of tasks) {
      const f = path.join(dir, name + '.json.gz'); if (held(f)) continue;
      let r; try { r = await S.post(ep, body, { key: `s3|map1y|${j.sym}|${name}|${j.T}`, sym: j.sym }); st.calls++; }
      catch (e) { if (e.code === 'S3_STOP') { st.stopped = e.message; return done(st); } throw e; }
      if (!r || !r.ok) { st.fail++; console.log('FAIL', j.sym, j.T, name, r && r.status, (r && r.error || '').slice(0, 100)); continue; }
      const d = side ? r.json && r.json.data && r.json.data[side === 'CE' ? 'ce' : 'pe'] : r.json && (r.json.data || r.json);
      const p = d && Array.isArray(d.timestamp) ? { bars: d.timestamp.length, t: d.timestamp, o: d.open, h: d.high, l: d.low, c: d.close, iv: d.iv, spot: d.spot, strike: d.strike } : { bars: 0 };
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, zlib.gzipSync(JSON.stringify({ sym: j.sym, T: j.T, request: body, ...p })));
      if (p.bars) st.ok++; else st.empty++;
    }
  }
  return done(st);
}
function done(st) { console.log('DONE', JSON.stringify(st)); fs.writeFileSync(path.join(D, 'dhan-index-status.json'), JSON.stringify(st)); }
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
