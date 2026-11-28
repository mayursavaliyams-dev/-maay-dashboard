'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   phase4-dhan — the ONE door to Dhan for the Phase 4 real-premium backtest.
   (PROMPT-OPTION-SYSTEM §4 Phase 4, owner spec 2026-10-09; docs/218)

   WHAT IT USES (repo modules only — no token or .env file is opened here):
     dhan-auth.status()   hours left on the stored token (never the token itself)
     dhan-auth.current()  the stored token while it has > DHAN_TOKEN_REFRESH_BEFORE_H
                          (forced to 0.4) hours left — so it can NEVER mint here;
                          below MIN_HOURS_LEFT this module refuses instead of asking
     dhan-history._post   the shared paced 'data' lane (dhan-rate), one request at a
                          time per process, ≥ gap between starts

   WHY ensureValid IS REPLACED IN THIS PROCESS ONLY: dhan-history calls
   dhan-auth.ensureValid() before every request; that GETs /v2/fundlimit each time
   (a second HTTP call per chart call) and MINTS a token when the broker refuses
   the held one. A weekend batch must do neither. The replacement returns the
   stored token (current(), no mint above 0.4 h) and is installed on this
   process's module object only — the repo file is unchanged.

   EVERY REQUEST IS COUNTED BEFORE IT IS SENT: one line per request in
   bt-data/phase4/calls/<IST day>-<worker>.jsonl (at, endpoint, key, status, ms,
   bars, error). The day total across all workers is the budget check.

   LIMITS (owner): ≤ 40,000 Dhan calls per IST day for this job (stop line here
   36,000 to leave room for the live bot), ≤ 5 req/s across processes (each worker
   ≥ gap ms between starts; 3 workers × 1.5 s = 2 req/s), back off on 429 / 805,
   refuse 08:55-15:35 IST on a trading weekday.
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..'); // was hardcoded C:/Users/Admin/Downloads/... (old PC); backup backups/claude-e14-20261124
const OUT = path.join(ROOT, 'bt-data', 'phase4');
const CALL_DIR = path.join(OUT, 'calls');
const IST_MS = 330 * 60000;
const DAY_STOP = Number(process.env.PHASE4_DAY_STOP || 36000);
const MIN_HOURS_LEFT = 0.6;

const istDay = (now = Date.now()) => new Date(now + IST_MS).toISOString().slice(0, 10);

/** inside the live bot's Dhan window (weekday 08:55-15:35 IST)? */
function marketWindow(now = Date.now()) {
  const d = new Date(now + IST_MS);
  if (d.getUTCDay() === 0 || d.getUTCDay() === 6) return false;
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return m >= 8 * 60 + 55 && m < 15 * 60 + 35;
}

/** today's calls across every worker's ledger (lines in calls/<day>-*.jsonl) */
function dayCount(day = istDay()) {
  let n = 0;
  let files = [];
  try { files = fs.readdirSync(CALL_DIR).filter((f) => f.startsWith(day) && f.endsWith('.jsonl')); } catch (_) { return 0; }
  for (const f of files) {
    try { const t = fs.readFileSync(path.join(CALL_DIR, f), 'utf8'); for (let i = 0; i < t.length; i++) if (t.charCodeAt(i) === 10) n++; } catch (_) { /* being written */ }
  }
  return n;
}
/** every ledger line ever written (all days, all workers) */
function allCalls() {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(CALL_DIR).filter((f) => f.endsWith('.jsonl')).sort(); } catch (_) { return out; }
  for (const f of files) {
    let t = ''; try { t = fs.readFileSync(path.join(CALL_DIR, f), 'utf8'); } catch (_) { continue; }
    for (const l of t.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch (_) { /* torn */ } }
  }
  return out;
}

/* T158 (docs/248): the shared daily counter data/api-calls/<IST day>.json. Every request of this process passes
   dhan-rate's 'data' lane, which reserves one call there BEFORE sending; this names the source. Workers 's3-*'
   are S3 (their rule: the day file must already exist, else 0 calls; cap from the file, 15,000); all others
   are 'phase4'. A refusal reaches post() as code DHAN_BUDGET and is turned into STOP. */
function sourceForWorker(worker) { return /^s3-/.test(String(worker || '')) ? 's3' : 'phase4'; }

let _h = null, _worker = 'w0', _seen = 0, _lastCount = 0, _lastCountAt = 0;
function init({ worker = 'w0', gapMs = 1500, timeoutMs = 60000 } = {}) {
  if (_h) return _h;
  _worker = worker;
  const src = sourceForWorker(worker);
  require(path.join(ROOT, 'api-calls.js')).setSource(src, { mustExist: src === 's3' });
  try { require(path.join(ROOT, 'node_modules', 'dotenv')).config({ path: path.join(ROOT, '.env'), quiet: true }); } catch (_) { /* env from the shell */ }
  process.env.DHAN_TOKEN_REFRESH_BEFORE_H = '0.4';
  process.env.DHAN_CHART_MIN_GAP_MS = String(Math.max(500, gapMs));
  process.env.DHAN_TIMEOUT_MS = String(timeoutMs);
  const auth = require(path.join(ROOT, 'dhan-auth.js'));
  auth.ensureValid = async () => {
    const st = auth.status();
    const left = st && st.stored ? st.stored.hoursLeft : null;
    if (!st.pastedTokenSet && !(left > MIN_HOURS_LEFT)) return { ok: false, reason: `stored token has ${left} h left (< ${MIN_HOURS_LEFT}) — this tool never mints; the live bot renews it` };
    const c = await auth.current();
    return c && c.ok ? { ok: true, token: c.token } : { ok: false, reason: (c && c.message) || 'no token' };
  };
  const DhanHistory = require(path.join(ROOT, 'dhan-history.js'));
  _h = new DhanHistory();
  _h.noUpstoxFallback = true;
  fs.mkdirSync(CALL_DIR, { recursive: true });
  return _h;
}

/* the call line is written BEFORE the request is sent (so a killed worker's in-flight call
   is still counted); its outcome goes to results/<day>-<worker>.jsonl afterwards */
function ledger(row) {
  fs.appendFileSync(path.join(CALL_DIR, `${istDay()}-${_worker}.jsonl`), JSON.stringify(row) + '\n');
}
function result(row) {
  const dir = path.join(OUT, 'results'); fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${istDay()}-${_worker}.jsonl`), JSON.stringify(row) + '\n');
}
/* CROSS-PROCESS RATE: worker j of N may START a request only inside its own 200 ms slot of an
   N × 200 ms cycle (PHASE4_SLOT="j/N"). Two workers can never start in the same slot, so the
   whole job starts at most 5 requests per second — with no shared state but the clock. */
async function waitSlot() {
  const m = /^(\d+)\/(\d+)$/.exec(String(process.env.PHASE4_SLOT || ''));
  if (!m) return;
  const j = Number(m[1]), N = Number(m[2]), SLOT = 200, cyc = N * SLOT;
  for (;;) {
    const now = Date.now(), pos = now % cyc, start = j * SLOT;
    if (pos >= start && pos < start + SLOT - 20) return;
    const wait = pos < start ? start - pos : cyc - pos + start;
    await new Promise((r) => setTimeout(r, wait + 2));
  }
}

/**
 * One counted Dhan POST. Returns { ok, json, status, ms, error, code }.
 * Never throws for HTTP errors; throws STOP (code 'STOP') for budget / window / auth.
 */
async function post(endpoint, body, meta = {}) {
  const h = init();
  if (marketWindow()) throw Object.assign(new Error('08:55-15:35 IST on a weekday — the live bot owns the Dhan lane'), { code: 'STOP' });
  const now = Date.now();
  if (now - _lastCountAt > 30e3 || _seen % 50 === 0) { _lastCount = dayCount(); _lastCountAt = now; _seen = 0; }
  if (_lastCount + _seen >= DAY_STOP) throw Object.assign(new Error(`day stop ${DAY_STOP} calls reached (${_lastCount + _seen})`), { code: 'STOP' });
  await waitSlot();
  const t0 = Date.now();
  const row = { at: new Date(t0).toISOString(), w: _worker, ep: endpoint, key: meta.key || null, sym: meta.sym || null };
  _seen++;
  ledger(row);
  try {
    const json = await h._post(endpoint, body);
    const d = json && json.data;
    let bars = null;
    if (d && d.ce && Array.isArray(d.ce.timestamp)) bars = d.ce.timestamp.length;
    else if (d && d.pe && Array.isArray(d.pe.timestamp)) bars = d.pe.timestamp.length;
    else if (json && Array.isArray(json.timestamp)) bars = json.timestamp.length;
    result({ ...row, status: 200, ms: Date.now() - t0, bars });
    return { ok: true, json, status: 200, ms: Date.now() - t0 };
  } catch (e) {
    const status = e.status || null;
    result({ ...row, status, ms: Date.now() - t0, err: String(e.message).slice(0, 200), code: e.code || null });
    if (e.code === 'NO_TOKEN') throw Object.assign(new Error(e.message), { code: 'STOP' });
    if (e.code === 'DHAN_BUDGET') throw Object.assign(new Error(`shared daily budget: ${e.message}`), { code: 'STOP', budget: e.budget || null });
    if (status === 401 || status === 403) throw Object.assign(new Error(`auth refused: ${e.message}`), { code: 'STOP' });
    return { ok: false, status, ms: Date.now() - t0, error: e.message, code: e.code || null, rate: e.code === 'DHAN_RATE' };
  }
}

module.exports = { init, post, dayCount, allCalls, marketWindow, istDay, sourceForWorker, OUT, CALL_DIR, DAY_STOP };
