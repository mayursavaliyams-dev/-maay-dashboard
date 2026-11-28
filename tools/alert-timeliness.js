#!/usr/bin/env node
'use strict';
/**
 * tools/alert-timeliness.js — are the 2940 alerts on time? (docs/ALERT-2940-TIMING-RESEARCH-2026-11-26.md, step 4)
 *
 *   node tools/alert-timeliness.js [YYYY-MM-DD] [--json] [--ticks]
 *
 * Default: data/alerts-engine/alerts-<day>.jsonl + the live shadow file tick-milestones-<day>.jsonl.
 * --ticks: rebuild the shadow tick events offline from the held tick archive (data/ticks/<day>, 0 broker calls) into a
 *          temp folder and compare against those — the method used for the 26-11 research (milestone p50 158 s).
 * Read only. INFO_ONLY. No Dhan / AI call.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const T = require('../alert-timeliness');
const TM = require('../tick-milestones');
const { dataPath } = require('../data-paths.js');

const args = process.argv.slice(2);
const day = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) || new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const asJson = args.includes('--json'), fromTicks = args.includes('--ticks');
if (args.includes('--help') || args.includes('-h')) { console.log('node tools/alert-timeliness.js [YYYY-MM-DD] [--json] [--ticks]'); process.exit(0); }
const dir = dataPath('alerts-engine', 'ALERTS_ENGINE_DIR');

function rebuildShadow() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'alert-timeliness-'));
  let levels = [1.5, 2, 3, 5, 10, 25], minLow = 1;
  try {
    const c = require('../safe-write').readJsonSync(path.join(__dirname, '..', 'config', 'alerts.json'), { fallback: null });
    const m = c && c.rules && c.rules.milestone;
    if (m && Array.isArray(m.levels) && m.levels.length) levels = m.levels;
    if (m && typeof m.minLow === 'number') minLow = m.minLow;
  } catch (e) { console.warn('[alert-timeliness] config/alerts.json unreadable, default levels used:', e.message); }
  const idx = TM.masterIndex();
  const tm = new TM.TickMilestones({ dir: out, levels: () => levels, minLow: () => minLow, contractOf: (k) => idx.get(k) || null, now: () => Date.parse(`${day}T00:00:00+05:30`) });
  const files = require('../tick-archive').dayFiles(day).filter((f) => /_FNO$/.test(f.seg));
  let bad = 0;
  for (const f of files) {
    let text = '';
    try { text = zlib.gunzipSync(fs.readFileSync(f.file), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString(); }
    catch (e) { bad++; console.warn(`[alert-timeliness] ${path.basename(f.file)} unreadable: ${e.message}`); continue; }
    for (const line of text.split('\n')) {
      if (!line) continue;
      let o = null; try { o = JSON.parse(line); } catch (e) { bad++; continue; }
      tm.onTick(`${f.seg}:${Number(o.id)}`, { last_price: o.ltp, at: o.r, ltt: o.t });
    }
  }
  return { out, files: files.length, bad, status: tm.status() };
}

let shadowDir = null, rebuilt = null;
if (fromTicks) { rebuilt = rebuildShadow(); shadowDir = rebuilt.out; }
const r = T.report({ dir, day, shadowDir });
if (rebuilt) r.rebuiltFromTicks = { files: rebuilt.files, badLines: rebuilt.bad, events: rebuilt.status.events, unknownContracts: rebuilt.status.unknown };
if (asJson || !r.ok) { console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 1); }
const f = (s) => (s.n ? `${s.p50}s / ${s.p90}s (n ${s.n})` : '—');
console.log(`alert timeliness ${day}: ${r.alerts} alerts · shadow tick events ${r.shadow.events} (matched ${r.shadow.matchedToAlert}, never alerted ${r.shadow.unalerted})${rebuilt ? ' · rebuilt from tick archive' : ''}`);
console.log('rule'.padEnd(20) + 'n'.padStart(6) + 'sent'.padStart(6) + '  ws%'.padStart(7) + '   event delay p50/p90'.padEnd(30) + 'tick delay p50/p90');
for (const x of r.rules) console.log(x.rule.padEnd(20) + String(x.n).padStart(6) + String(x.sent).padStart(6) + String(x.wsShare == null ? '—' : x.wsShare).padStart(7) + '   ' + f(x.eventDelay).padEnd(27) + f(x.tickDelay));
