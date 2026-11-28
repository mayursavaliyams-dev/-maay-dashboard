'use strict';
// S3 MASTER STEP 2A "nightly audit": compare what the LIVE one-side scanner recorded for a day
// (data/continuous/<day>.jsonl, written by the running bot) with the held-bar replay of the same day
// (data/continuous/replay-<day>.json, tools/oneside-replay.js). Offline, read-only, 0 Dhan.
// Mismatch > 1 % on any event-state count, phone-lane count, or phone-alert (symbol|state|lane) set -> FLAG for S1.
//   node backtest-s3/nightly-audit.js --day YYYY-MM-DD
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const LIMIT_PCT = 1;

function pctDiff(a, b) {
  if (a === b) return 0;
  const base = Math.max(Math.abs(a), Math.abs(b));
  return base === 0 ? 0 : (100 * Math.abs(a - b)) / base;
}

function compare(liveLines, replay) {
  const events = liveLines.filter(r => r && r.type === 'event');
  const liveStates = {}, liveLanes = {}, liveAlerts = new Set();
  for (const e of events) {
    liveStates[e.state] = (liveStates[e.state] || 0) + 1;
    if (e.lane) {
      liveLanes[e.lane] = (liveLanes[e.lane] || 0) + 1;
      liveAlerts.add(`${e.symbol}|${e.state}|${e.lane}`);
    }
  }
  const repAlerts = new Set((replay.alerts || []).map(a => `${a.symbol}|${a.state}|${a.lane}`));
  const rows = [];
  const add = (kind, key, live, rep) => {
    const d = pctDiff(live, rep);
    rows.push({ kind, key, live, replay: rep, diffPct: +d.toFixed(2), flag: d > LIMIT_PCT });
  };
  const states = new Set([...Object.keys(liveStates), ...Object.keys(replay.events || {})]);
  for (const s of [...states].sort()) add('state', s, liveStates[s] || 0, (replay.events || {})[s] || 0);
  const lanes = new Set([...Object.keys(liveLanes), ...Object.keys(replay.phoneAlerts || {})]);
  for (const l of [...lanes].sort()) add('lane', l, liveLanes[l] || 0, (replay.phoneAlerts || {})[l] || 0);
  const onlyLive = [...liveAlerts].filter(k => !repAlerts.has(k)).sort();
  const onlyReplay = [...repAlerts].filter(k => !liveAlerts.has(k)).sort();
  const union = new Set([...liveAlerts, ...repAlerts]).size;
  const alertMismatchPct = union ? +((100 * (onlyLive.length + onlyReplay.length)) / union).toFixed(2) : 0;
  const flagged = rows.some(r => r.flag) || alertMismatchPct > LIMIT_PCT;
  return {
    limitPct: LIMIT_PCT, liveEvents: events.length, rows,
    alerts: { live: liveAlerts.size, replay: repAlerts.size, onlyLive, onlyReplay, mismatchPct: alertMismatchPct },
    verdict: flagged ? 'MISMATCH' : 'MATCH',
  };
}

function auditDay(day) {
  const liveF = path.join(ROOT, 'data/continuous', `${day}.jsonl`);
  const repF = path.join(ROOT, 'data/continuous', `replay-${day}.json`);
  if (!fs.existsSync(liveF) || !fs.existsSync(repF)) {
    return { day, verdict: 'NO DATA', missing: [liveF, repF].filter(f => !fs.existsSync(f)).map(f => path.relative(ROOT, f)) };
  }
  const live = fs.readFileSync(liveF, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } });
  const badLines = live.filter(x => x === null).length;
  const replay = JSON.parse(fs.readFileSync(repF, 'utf8'));
  return { day, kitVersion: replay.kitVersion || null, identicalTwice: replay.identicalTwice ?? null, badLines, ...compare(live, replay) };
}

if (require.main === module) {
  const i = process.argv.indexOf('--day');
  const day = i > 0 ? process.argv[i + 1] : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) { console.error('usage: --day YYYY-MM-DD'); process.exit(2); }
  const o = { createdAt: new Date().toISOString(), note: 'live scanner vs held-bar replay; INFO_ONLY, 0 Dhan', ...auditDay(day) };
  const dir = path.join(ROOT, 'reports/s3/audit');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `nightly-${day}.json`), JSON.stringify(o, null, 1));
  console.log(`${day}: ${o.verdict}` + (o.rows ? ' | ' + o.rows.map(r => `${r.kind}:${r.key} ${r.live}/${r.replay}`).join(' ') + ` | alerts ${o.alerts.live}/${o.alerts.replay} mismatch ${o.alerts.mismatchPct}%` : ` missing ${o.missing.join(', ')}`));
}
module.exports = { compare, auditDay, pctDiff };
