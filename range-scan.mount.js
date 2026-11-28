'use strict';
/**
 * range-scan.mount.js — S1 T280: LIVE RANGE + RESULTS SCANNER mount.
 *
 * 09:15–15:30 IST: ONE batched Dhan equity-quote call for every F&O stock, every
 * 60 s (≈ 375 calls/day), counted in the shared Dhan counter as source
 * 'tool:range-live' (the S1 tools share). Prices land in data/range/live.json;
 * after each update the snapshot is reassembled (price-dependent fields only —
 * history/results/OI are static through the day; the full 18:30 rebuild re-runs
 * the same assembly after the 19:30 OI + results refresh). LTP older than 3 min
 * → status STALE, fields keep the last value with a stale flag.
 *
 * The new score is INFO_ONLY (no alerts, no order code) until the S3 E-RANGE
 * study says PROMISING — the order's standing condition.
 */
const fs = require('fs');
const path = require('path');

const { ROOT } = require('./data-paths.js');
const SW = require('./safe-write.js');

const DATA = path.join(ROOT, 'data/range');
const LIVE = path.join(DATA, 'live.json');
const INTERVAL_MS = 60000;                    // the order: every 60 s
const STALE_MS = 3 * 60000;                   // the order: LTP older than 3 min → STALE

/** market hours in local (IST) time */
function inWindow(now = new Date()) {
  /* 26-11 fix: getUTCHours() is UTC on every PC (the old comment assumed IST) -> the loop ran 14:45-21:00 IST and made a
     218-symbol Dhan quote batch every minute after the close. Shift to IST explicitly. */
  const ist = new Date(now.getTime() + 330 * 60e3);
  const t = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return t >= 9 * 60 + 15 && t <= 15 * 60 + 30;
}

function securityIds() {
  // data/dhan/instrument-map.json: SYM → { equity: { securityId, segment } , … }
  const map = SW.readJsonSync(path.join(ROOT, 'data/dhan/instrument-map.json'));
  const out = [];
  for (const [sym, e] of Object.entries(map.map || map)) {
    const eq = e.equity;
    if (eq && eq.securityId) out.push({ sym, id: Number(eq.securityId), seg: eq.segment || 'NSE_EQ' });
  }
  return out;
}

function mount(app, deps) {
  const apiCalls = deps.apiCalls || null;
  const ids = securityIds();
  let timer = null;
  let running = false;

  async function tick() {
    if (running) return;                        // never overlap a batch
    running = true;
    const at = new Date().toISOString();
    try {
      // ONE call for the whole equity basket (Dhan allows 1000 ids/call; ~315 here)
      const priceMap = {};
      const call = async (seg, list, i) => {
        const raw = await deps.quoteBatch(seg, list.map((x) => x.id));
        if (apiCalls && apiCalls.reserve) apiCalls.reserve('tool:range-live', 1);  // 1 REST call
        for (const x of list) {
          const q = raw && raw[String(x.id)];
          priceMap[x.sym] = q && q.last_price != null ? q.last_price : (q && q.close_price != null ? q.close_price : null);
        }
      };
      if (typeof deps.quoteBatch === 'function') {
        const bySeg = {};
        for (const x of ids) (bySeg[x.seg] = bySeg[x.seg] || []).push(x);
        for (const [seg, list] of Object.entries(bySeg)) await call(seg, list, 0);
      }
      SW.writeJsonSync(LIVE, {
        at, source: 'dhan equity quoteBatch (one batched call / 60 s)',
        prices: priceMap,
        n: Object.keys(priceMap).length,
        null: ids.length - Object.values(priceMap).filter((v) => v != null).length,
      });
      // price-dependent recompute (history/results/OI are static through the day)
      try { require('./scripts/range-snapshot.js').build(); }
      catch (e) { /* snapshot rebuild is advisory here; the API reads the last one */ }
    } catch (e) {
      // a failed batch keeps the last live.json untouched (STALE logic surfaces it);
      // no alert — the order's score is INFO_ONLY until the E-RANGE study
      console.error('[range-scan] live tick:', e.message);
    }
    running = false;
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => { if (inWindow()) tick(); }, INTERVAL_MS);
    timer.unref && timer.unref();
    if (inWindow()) tick();
    console.log(`[range-scan] mounted — live LTP loop ${ids.length} symbols / ${INTERVAL_MS / 1000} s (09:15–15:30 IST), /api/range/* INFO_ONLY`);
  }

  /* ── STEP 6 API ─────────────────────────────────────────────────────────── */
  const latest = () => SW.readJsonSync(path.join(DATA, 'latest.json'));

  app.get('/api/range/summary', (req, res) => {
    const snap = latest();
    if (!snap) return res.status(404).json({ ok: false, error: 'NO_SNAPSHOT', note: 'run `node scripts/range-snapshot.js` first' });
    const sort = String(req.query.sort || 'pctBelow52HighLive').replace(/^-/u, '');
    const dir = String(req.query.sort || '').startsWith('-') ? -1 : 1;
    const rows = snap.rows
      .filter((r) => !r.missing)
      .sort((a, b) => {
        const av = a[sort], bv = b[sort];
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return (av < bv ? -1 : av > bv ? 1 : 0) * dir;
      });
    res.json({ ok: true, day: snap.day, generatedAt: snap.generatedAt, coverage: snap.coverage,
      live: snap.source.live, count: rows.length, rows });
  });

  app.get('/api/range/health', (req, res) => {
    const snap = latest();
    const live = SW.readJsonSync(LIVE);
    const st = live ? Math.round((Date.now() - new Date(live.at).getTime()) / 1000) : null;
    res.json({
      ok: true, asOf: snap ? snap.generatedAt : null,
      coverage: snap ? snap.coverage : null,
      live: live ? { at: live.at, ageSec: st, stale: st != null && st > STALE_MS / 1000 } : null,
      infoOnly: 'INFO_ONLY — needs live VWAP/OI/IV confirmation',
      note: 'new score stays INFO_ONLY (no alerts) until the S3 E-RANGE study says PROMISING',
    });
  });

  app.get('/api/range/buckets', (req, res) => {
    const snap = latest();
    if (!snap) return res.status(404).json({ ok: false, error: 'NO_SNAPSHOT' });
    const b = { A: [], B: [], C: [], D: [], E: [] };
    for (const r of snap.rows) if (!r.missing && b[r.status]) b[r.status].push(r.symbol);
    res.json({ ok: true, day: snap.day,
      buckets: { A: b.A.length, B: b.B.length, C: b.C.length, D: b.D.length, E: b.E.length },
      members: b,
      watch: snap.rows.filter((r) => !r.missing && (r.side === 'CALL WATCH' || r.side === 'PUT WATCH'))
        .map((r) => ({ symbol: r.symbol, side: r.side, dir: r.dir, score: r.score, price: r.price })),
      infoOnly: 'INFO_ONLY — needs live VWAP/OI/IV confirmation' });
  });

  app.get('/api/range/:symbol', (req, res) => {
    const sym = String(req.params.symbol || '').toUpperCase();
    const snap = latest();
    const row = snap ? snap.rows.find((r) => r.symbol === sym) : null;
    if (!row) return res.status(404).json({ ok: false, error: 'SYMBOL_NOT_IN_UNIVERSE', symbol: sym });
    const hist = SW.readJsonSync(path.join(DATA, 'history', sym + '.json'));
    const resu = SW.readJsonSync(path.join(DATA, 'results', sym + '.json'));
    res.json({
      ok: true, symbol: sym, ...row,
      history: { asOf: hist && hist.asOf, n: hist && hist.n, splitEvents: hist ? hist.splitEvents : null, demerger: !!(hist && hist.demerger) },
      results12: resu ? resu.quarters.slice(0, 12) : null,
      priceQuarters12: row.priceQuarters ? row.priceQuarters.slice(-12) : null,
      yearly: row.yearly,
    });
  });

  return { start, tick };
}

module.exports = { mount, securityIds, inWindow };
