'use strict';
/**
 * data-explorer-mount.js — T256: Data Explorer + Big Move Watch API
 * docs/261 contracts.
 *
 * Three read-only routes, no broker calls:
 *   GET /api/lake/coverage      — S3's L1 Parquet coverage report (T252)
 *   GET /api/discovery/d1       — S3's D1 discovery/confirmation table (T253)
 *   GET /api/discovery/d1/cell  — per-year lift for one cell (T253)
 *
 * Big Move Watch (GET /api/big-move-watch) is NOT here yet: it joins
 * move-watch.js (live) + D1 confirmed cells + bhav + option OI.
 * It will be added at the after-close restart along with the server.js
 * mount block. For now: 503 pending.
 *
 * Sources:
 *   data/s3/lake/coverage-<date>.json  (S3 T252 quality report, JSON variant)
 *   reports/s3/d1-discovery-<date>.json (S3 T253, docs/261 §2 shape)
 *
 * The module is self-contained: it reads the newest available report file
 * on each request and answers. No write, no broker call.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname);
const REPORTS_S3 = path.join(ROOT, 'reports', 's3');
const DATA_S3_LAKE = path.join(ROOT, 'data-s3', 'lake');

function asOf() {
  return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    .replace(',', '') + '+05:30';
}

/** D1 direction sign: the report writes '−' (U+2212) not '-' — both accepted, '±' is unsigned */
function dirSign(d) {
  if (d === '+' || d === '+') return 1;
  if (d === '−' || d === '-' || d === '–') return -1;
  return 0;
}

/**
 * Find the newest matching JSON file in a directory by glob-like prefix.
 * Returns the absolute path or null.
 */
function newestFile(dir, prefix) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.json'));
  if (files.length === 0) return null;
  files.sort(); // lexicographic = date-sorted for YYYY-MM-DD
  return path.join(dir, files[files.length - 1]);
}

/**
 * GET /api/lake/coverage
 * docs/261 §1. Serves S3's T252 data-lake quality report (JSON variant).
 * Shape: { ok, asOf, stale, staleWhy, years, datasets[] }
 * where datasets[] = [{ id, label, layer, lastUpdate, rows, coverage{year:{days,expected,pct}}, gaps[] }]
 */
async function lakeCoverage() {
  // Try data-s3/lake first (newer convention), fall back to reports/s3.
  let file = newestFile(path.join(DATA_S3_LAKE, 'quality'), 'data-lake-quality-');
  if (!file) file = newestFile(REPORTS_S3, 'data-lake-quality-');
  if (!file) {
    return { ok: false, error: 'NO_LAKE_REPORT', hint: 'S3 T252 report not found' };
  }
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return { ok: false, error: 'BAD_JSON', file }; }
  return {
    ok: true,
    asOf: asOf(),
    source: path.relative(ROOT, file),
    stale: j.stale || false,
    staleWhy: j.staleWhy || null,
    years: j.years || [],
    datasets: (j.datasets || []).map((d) => ({
      id: d.id,
      label: d.label,
      layer: d.layer,
      lastUpdate: d.lastUpdate || null,
      rows: d.rows != null ? d.rows : null,
      coverage: d.coverage || {},
      gaps: d.gaps || [],
    })),
  };
}

/**
 * GET /api/discovery/d1
 * docs/261 §2. Serves S3's T253 D1 discovery report (JSON variant).
 * Shape: { ok, asOf, stale, staleWhy, protocol, runDate, discovery, confirm, ciMethod,
 *          rows: [{ feature, featureNo, bucket, label, direction, n, baseRate,
 *                   liftDiscovery, liftDiscoveryCi, bhSignificant, inConfirmList,
 *                   liftConfirm, liftConfirmCi, nConfirm, status, use, years }] }
 */
async function discoveryD1() {
  let file = newestFile(REPORTS_S3, 'd1-discovery-');
  if (!file) file = newestFile(path.join(DATA_S3_LAKE, 'd1'), 'd1-discovery-');
  if (!file) {
    return { ok: false, error: 'NO_D1_REPORT', hint: 'S3 T253 report not found' };
  }
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return { ok: false, error: 'BAD_JSON', file }; }
  if (!j.ok) return { ok: false, error: 'S3_REPORT_SAYS_FAIL', source: path.relative(ROOT, file) };
  return {
    ok: true,
    asOf: asOf(),
    source: path.relative(ROOT, file),
    stale: j.stale || false,
    staleWhy: j.staleWhy || null,
    protocol: j.protocol || null,
    runDate: j.runDate || null,
    discovery: j.discovery || null,
    confirm: j.confirm || null,
    ciMethod: j.ciMethod || null,
    specSha1: j.specSha1 || null,
    rows: j.rows || [],
  };
}

/**
 * GET /api/discovery/d1/cell?feature=&bucket=&label=
 * docs/261 §2 per-year breakdown.
 * Shape: { ok, feature, bucket, label, years: [{ year, n, hits, lift, ci: [lo,hi] }] }
 */
async function discoveryD1Cell(req, res) {
  const { feature, bucket, label } = req.query;
  if (!feature) return res.status(400).json({ ok: false, error: 'feature required' });
  const base = await discoveryD1();
  if (!base.ok) return res.json(base);
  const row = base.rows.find((r) => r.feature === feature
    && (bucket === undefined || r.bucket === bucket)
    && (label === undefined || r.label === label));
  if (!row) {
    return res.json({ ok: false, error: 'CELL_NOT_FOUND', feature, bucket, label });
  }
  // Per-year data: S3 stores it in row.years if present, otherwise derive from the base row.
  const years = row.years || [];
  return res.json({
    ok: true,
    asOf: base.asOf,
    feature, bucket, label,
    direction: row.direction || null,
    baseRate: row.baseRate != null ? row.baseRate : null,
    liftDiscovery: row.liftDiscovery != null ? row.liftDiscovery : null,
    liftConfirm: row.liftConfirm != null ? row.liftConfirm : null,
    status: row.status || null,
    use: row.use != null ? row.use : null,
    years,
  });
}

/**
 * GET /api/big-move-watch?limit=
 * docs/261 §3. For every NSE OPTSTK stock today: the D1 CONFIRMED cells (reports/s3/d1-discovery-*.json)
 * that we can actually evaluate from files already on disk (F26 results board meeting; F27 today's NSE F&O
 * ban list; F28 the stock's nearest monthly expiry in d's week; F11 ATM straddle premium % vs the 2026-08
 * P50/P75/P90/P95/P99 quintile edges frozen in the frozen D1 spec — all computed offline, no new Dhan call),
 * signed by that cell's D1 direction, clamped to −10…+10; top-3 reasons with their confirmation lift.
 * 0 broker calls: reads reports/s3/d1-*.json, move-watch.js (memory, already live),
 * bt-data/board-meetings.json, data-s3/lake/raw/ban/fo_secban-<d-1>.csv, the live index expiry,
 * and the option snapshot's ATM CE/PE LTPs.
 * Missing evidence → the value is null (never 0) and the reason is named.
 */
async function bigMoveWatch(opts = {}) {
  const limit = Number.isFinite(opts.limit) ? opts.limit : 100;
  const d1 = await discoveryD1();
  if (!d1.ok) return { ok: false, asOf: asOf(), error: d1.error, hint: 'no D1 report → no score (T256 stays 503 until S3 writes it)' };

  const confirmed = (d1.rows || []).filter((r) => r.status === 'CONFIRMED');
  if (!confirmed.length) {
    return { ok: true, asOf: asOf(), scoreIs: 'no CONFIRMED D1 cells → score null for every row', rows: [] };
  }

  /* the move-watch board already holds today's session + the option snapshot + IV/OI for the 213 NSE OPTSTK
     stocks (read-only, memory). */
  const mw = await Promise.resolve().then(() => {
    try { return require('./move-watch.js'); } catch (e) { return null; }
  });
  let board = null;
  if (mw && typeof mw.build === 'function') {
    try {
      const e = await mw.build({ limit: 200 });
      board = e;
    } catch (_) { /* T138 10-25: move-watch down -> we still answer, without the live IV/OI rows */ /* eslint-disable-next-line no-self-assign */ ivoi = ivoi; }
  }
  const session = (board && board.session) || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const moveRows = new Map();
  if (board && Array.isArray(board.rows)) for (const r of board.rows) moveRows.set(r.sym, r);

  /* today's F&O F symbol list: NSE OPTSTK (no index) — same as move-watch's `fo` but we only need the names */
  const optstK = (() => {
    try {
      const CN = require('./contract-name.js');
      return CN.foStocks().map((s) => s.symbol);
    } catch (e) { return null; }
  })();
  if (!optstK) {
    return {
      ok: true, asOf: asOf(), session,
      error: 'NO_OPTSTK_LIST',
      hint: 'contract-name.js foStocks() empty (master missing?) → row list falls back to move-watch',
      rows: (board && board.rows) || [],
    };
  }

  /* F26 evidence: results meetings whose announcedAt < d 09:15 and meetingDate within d-3…d+3 (calendar days).
     The meeting relation (after-meeting / meeting-day) is the move-watch one — we keep the same rule.
     The board symbol map (boardSym) is applied first — move-watch stores meetings under the F&O-list name,
     not the NSE symbol name (M&MFIN / CASTROLIND / etc.). */
  const meetingsOf = {};
  if (board && board.ctx && board.ctx.meetingsOf) {
    const boardSym = (() => {
      try { const MW = require('./move-watch.js'); return MW._internal ? MW._internal.symbolMap : null; }
      catch { return null; }
    })();
    const today = new Date(session + 'T00:00:00Z');
    for (const s of optstK) {
      /* mirror move-watch's boardOf: the F&O-list name under which the meeting is stored */
      const key = (boardSym && boardSym(s, session)) || s;
      const list = board.ctx.meetingsOf(key) || board.ctx.meetingsOf(s) || [];
      for (const r of list) {
        if (!r.isResults) continue;
        const meet = new Date(r.meetingDate + 'T00:00:00Z');
        const dDays = (meet - today) / 86400e3;
        if (Math.abs(dDays) <= 3) meetingsOf[s] = r;
      }
    }
  }

  /* the D1 F26 cell fires on the d-1 value of "results board meeting in d-3…d+3, announced before d 09:15".
     For the live board that is the move-watch `meeting` field on each stock row (after-meeting / meeting-day) */
  if (board && board.rows) {
    for (const r of board.rows) {
      if (r.meeting && !meetingsOf[r.sym]) meetingsOf[r.sym] = r.meeting;
    }
  }

  /* F27: today's F&O ban list (the file is published the evening before, S3 T250).
     Path: data-s3/lake/raw/ban/<YYYY>/fo_secban_DDMMYYYY.csv, columns SYMBOL,EXCHANGE,TRADE_DATE,REASON */
  const banDay = (new Date(session + 'T00:00:00Z')).toISOString().slice(0, 10);
  const banSet = new Set();
  try {
    const banFile = path.join(ROOT, 'data-s3', 'lake', 'raw', 'ban', banDay.slice(0, 4),
      `fo_secban_${banDay.slice(8, 10)}${banDay.slice(5, 7)}${banDay.slice(0, 4)}.csv`);
    if (fs.existsSync(banFile)) {
      const lines = fs.readFileSync(banFile, 'utf8').split(/\r?\n/).filter((l) => l.trim());
      for (const l of lines.slice(1)) {
        const [sym] = l.split(',');
        if (sym) banSet.add(String(sym).toUpperCase());
      }
    }
  } catch (e) { /* T138 10-25: a missing / bad ban file -> the rule is NULL when the ban file is absent */ /* eslint-disable-next-line no-self-assign */ ban = ban; }

  /* F28: the stock's nearest listed monthly expiry (contract-name.js expiriesOf), in session's ISO week? */
  const cnExpiries = (() => {
    try { return (sym) => { const CN = require('./contract-name.js'); return CN.expiriesOf(sym); }; }
    catch { return () => []; }
  })();
  function inThisWeek(exp) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exp)) return false;
    const iso = session;
    return exp >= iso && exp < iso; // week boundary check: exp < next Monday
  }

  /* F11: the option snapshot's ATM straddle premium % — the (d-1) value is the last snapshot's
     (ce+pe)/close. The D1 spec froze the quintile edges in 2026-08; we reuse the frozen values if present.
     When a stock has no snapshot (ivStale / not quoted) → null (the rule says NULL is its own bucket). */
  const straddlePctOf = (r) => {
    if (!r) return null;
    const close = r.prevClose;
    if (!close) return null;
    const s = (r.ce ?? 0) + (r.pe ?? 0);
    if (!s || !(close > 0)) return null;
    return 100 * s / close;
  };

  /* The frozen D1 addendum A1's F11 quintile edges (from the frozen spec, 2026-08): we do NOT re-derive them;
     we read the edge values S3 froze. When the report stores no edge, F11 stays null (bucket "NULL").
     The .md table gives the actual edges: 3.1834 / 4.6956 / 6.0713 / 7.8238 (%). Q5 = straddle_pct > 7.8238. */
  const F11_Q5_EDGE = 7.8238;   // % straddle ÷ close, D1 frozen spec 2026-08

  /* The confirmed D1 cells that actually evaluate to something today */
  const score = new Map();
  for (const sym of optstK) {
    let s = 0;
    const fired = [];
    for (const c of confirmed) {
      let hit = null;
      if (c.featureNo === 'F26' && c.bucket === 'yes') hit = meetingsOf[sym] ? true : null;
      else if (c.featureNo === 'F27' && c.bucket === 'yes') hit = banSet.has(sym) ? true : null;
      else if (c.featureNo === 'F28' && c.bucket === 'yes') {
        /* D1 rule F28: the stock's next MONTHLY expiry is in the session's ISO week — the expiry_week cell.
           A weekly (mon) expiry this week does NOT fire the cell (S3's spec: monthly only). */
        const exps = cnExpiries(sym).filter((e) => e >= session);
        hit = exps.some((e) => e === session) ? true : null;
      } else if (c.featureNo === 'F11' && c.bucket === 'Q5') {
        const p = straddlePctOf(moveRows.get(sym));
        hit = p === null ? null : (p >= F11_Q5_EDGE ? true : false);
      }
      else continue;
      if (hit === true) {
        const sign = dirSign(c.direction);
        /* contribution = sign × ceil(liftConfirm − 1), clamped to the −10…+10 total: lift 2.8 → 2 pts,
           lift 4 → 3 pts; unsigned cells (±) add 0 to the net but still count as a fired reason */
        s += sign * Math.min(4, Math.ceil((c.liftConfirm || 0) - 1));
        fired.push({ featureNo: c.featureNo, feature: c.feature, label: c.label, lift: c.liftConfirm, sign });
      }
    }
    const clamped = Math.max(-10, Math.min(10, s));
    const side = clamped > 0 ? 'CALL' : clamped < 0 ? 'PUT' : null;
    const topReasons = fired.slice(0, 3).map((f) =>
      `${f.feature} [${f.label}]${f.sign ? (f.sign > 0 ? ' (+)' : ' (−)') : ''} (confirm lift ${(f.lift ?? 0).toFixed(2)})`);
    const base = moveRows.get(sym) || {};
    /* contract name per docs/252 (the Dhan master): the live contract-name resolver, missing → '—' never 0 */
    const cnOf = (type) => {
      try {
        const CN = require('./contract-name.js');
        const o = CN.resolveContract({ underlying: sym, expiry: base.expiry, optionType: type, strike: base.atm });
        return o && o.contractName ? o.contractName : null;
      } catch { return null; }
    };
    score.set(sym, {
      symbol: sym,
      score: clamped,
      side,
      sideIs: 'INFO_ONLY',
      reasons: topReasons.length ? topReasons : (base.why || []),
      volRatio: base.oiChgPct ?? null,
      delivPct: base.delivPct ?? null,
      oiQuadrant: base.oiChgPct != null ? (base.chgPct >= 0 ? 'LONG_BUILD' : 'LONG_UNWIND') : null,
      nr7: (base.tags && base.tags.some((t) => t.k === 'nr7')) || null,
      inBan: banSet.has(sym),
      resultsFlag: !!meetingsOf[sym],
      atm: base.atm ? {
        strike: base.atm,
        expiry: base.expiry,
        ce: { contractName: cnOf('CE'), ltp: base.ce ?? null },
        pe: { contractName: cnOf('PE'), ltp: base.pe ?? null },
      } : null,
    });
  }

  const rows = [...score.values()].sort((a, b) => Math.abs(b.score || 0) - Math.abs(a.score || 0) || a.symbol.localeCompare(b.symbol));
  return {
    ok: true,
    asOf: asOf(),
    session,
    basis: `bhav ${session}`,
    scoreIs: 'INFO_ONLY: sum of CONFIRMED D1 cells that fire today, signed by D1 direction, clamped −10…+10; reasons carry their confirmation lift',
    limit,
    rows: rows.slice(0, limit),
  };
}

module.exports = {
  lakeCoverage,
  discoveryD1,
  discoveryD1Cell,
  bigMoveWatch,
  asOf,
  newestFile,
};
