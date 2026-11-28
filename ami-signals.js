/* ami-signals.js  —  AmiBroker signal exports → API for /ami-signals.html
 *
 * Reads what AmiBroker writes into the export folder. Nothing else in the
 * bot touches these files, so this module is read-only and additive:
 * if the folder is missing it serves an empty list instead of throwing.
 *
 *   signals.js / signals.json      one row per live signal (any timeframe)
 *   options/option_master.csv      underlying spot + strike step (from NSE)
 *   options/dead_symbols.txt       symbols the feed does not serve
 *
 * Mounted from server.js:  require('./ami-signals')(app);
 */
'use strict';

const fs = require('fs');
const AMI = require('./ami-integration');
const path = require('path');

const EXPORT_DIR = process.env.AMI_EXPORT_DIR ||
  path.join(process.env.USERPROFILE || process.env.HOME || '', 'Documents', 'ami_export');

const INDEX_NAMES = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY',
  'NIFTYNXT50', 'NIFTYFPI', 'SENSEX', 'BANKEX']);

const OPT_RE = /^([A-Z&:\-.]+?)(\d{6})([CP])(-?\d+(?:\.\d+)?)$/;
const STATUS = { 0: 'running', 1: 'target', 2: 'stop' };
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

/* ── tiny cached file readers ─────────────────────────────────────────────── */

function cached(loader) {
  let stamp = -1, value = null;
  return (file) => {
    let mt = 0;
    try { mt = fs.statSync(file).mtimeMs; } catch (_) { return loader(null); }
    if (mt !== stamp) { value = loader(file); stamp = mt; }
    return value;
  };
}

const readMaster = cached((file) => {
  const out = new Map();
  if (!file) return out;
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return out; }
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return out;
  const head = lines[0].split(',');
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(',');
    const row = {};
    head.forEach((h, j) => { row[h.trim()] = (cells[j] || '').trim(); });
    if (row.symbol) out.set(row.symbol, row);
  }
  return out;
});

const readDead = cached((file) => {
  if (!file) return new Set();
  try {
    return new Set(fs.readFileSync(file, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean));
  } catch (_) { return new Set(); }
});

function readSignalFile() {
  const candidates = ['signals.json', 'signals.js'].map(f => path.join(EXPORT_DIR, f));
  for (const file of candidates) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (_) { continue; }
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0 || b < 0) continue;
    try {
      const data = JSON.parse(text.slice(a, b + 1));
      let mtime = 0;
      try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}
      return { data, file: path.basename(file), mtime };
    } catch (_) { /* half-written file — try the next one */ }
  }
  return { data: { updated: '', rows: [] }, file: null, mtime: 0 };
}

/* ── turn a raw symbol into something a human can filter on ───────────────── */

function expiryLabel(yymmdd) {
  const y = Number(yymmdd.slice(0, 2)), m = Number(yymmdd.slice(2, 4)), d = yymmdd.slice(4, 6);
  if (!m || m > 12) return yymmdd;
  return `${d}-${MONTHS[m - 1]}-20${String(y).padStart(2, '0')}`;
}

function classify(symbol, master) {
  const m = OPT_RE.exec(symbol);
  if (m) {
    const [, u, e, t, kRaw] = m;
    const k = Number(kRaw);
    const info = master.get(u) || {};
    const spot = Number(info.ltp || 0);
    const step = Number(info.step || info.strike_step || 0);
    let moneyness = '';
    if (spot) {
      const tol = step ? step / 2 : spot * 0.002;
      if (Math.abs(k - spot) <= tol) moneyness = 'ATM';
      else if ((t === 'C' && k < spot) || (t === 'P' && k > spot)) moneyness = 'ITM';
      else moneyness = 'OTM';
    }
    return {
      segment: INDEX_NAMES.has(u) ? 'index_option' : 'stock_option',
      underlying: u, expiry: e, expiry_label: expiryLabel(e),
      opt_type: t === 'C' ? 'CE' : 'PE', strike: k, spot, moneyness,
    };
  }
  const base = symbol.replace(/1!$/, '').split(':').pop();
  const blank = { underlying: base, expiry: '', expiry_label: '', opt_type: '', strike: null, spot: 0, moneyness: '' };
  if (symbol.startsWith('MCX:')) return { segment: 'commodity', ...blank };
  if (/^(FX|FX_IDC):/.test(symbol) || /INR1!$/.test(symbol)) return { segment: 'forex', ...blank };
  if (symbol === 'TVC:DXY') return { segment: 'forex', ...blank };
  if (INDEX_NAMES.has(base) || /^(SP|DJ|NASDAQ|TVC|BSE):/.test(symbol)) return { segment: 'index', ...blank };
  if (/1!$/.test(symbol)) return { segment: 'future', ...blank };
  return { segment: 'stock', ...blank };
}

/* WHAT THE PREMIUM ACTUALLY DID, beside what the formula said it would.
 *
 * `optionHL` is injected by server.js (it owns both high/low stores). This module
 * stays read-only and knows nothing about them; if it is not supplied — a test, an
 * older mount — every row simply carries hl:null and the page says so.
 *
 * `target_in_range` / `stop_in_range` are the honest verbs. They mean the level
 * sits between the lowest and highest premium OBSERVED today, which is not the
 * same claim as "it traded there": for a stock option the observations are about
 * 14 minutes apart. Never render these as "hit". */
function attachHL(row, optionHL) {
  if (typeof optionHL !== 'function' || !row.opt_type || row.strike === null) return row;
  const hl = optionHL({ underlying: row.underlying, strike: row.strike,
                        opt_type: row.opt_type, segment: row.segment });
  if (!hl) return row;
  const within = (x) => (typeof x === 'number' && hl.low > 0 && hl.high > 0 ? x >= hl.low && x <= hl.high : null);
  row.hl = hl;
  row.target_in_range = within(row.target);
  row.stop_in_range = within(row.stop);
  return row;
}

function loadRows(optionHL) {
  if (!AMI.enabled) return { rows: [], meta: { disabled:true, reason:'AMIBROKER_TEMPORARILY_DISABLED', mtime:null, build:null } };
  const { data, file, mtime } = readSignalFile();
  const master = readMaster(path.join(EXPORT_DIR, 'options', 'option_master.csv'));
  /* dead_symbols.txt was written by the coverage check against the OLD
     universe file. A v4 row only exists because its symbol had enough bars,
     so greying it out from that stale list would contradict the row itself —
     e.g. BAJAJ-AUTO1!, which v4 may legitimately use when the cash symbol has
     no data, sits in the old dead list. v4 reports what it could not scan in
     its own `skipped`; the stale file is consulted only for pre-v4 output. */
  const isV4 = /^v4/.test(String((data && data.build) || ''));
  const dead = isV4 ? new Set() : readDead(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'));

  const rows = (data.rows || []).map((r) => {
    const symbol = r.s || '';
    const base = {
      symbol,
      timeframe: r.tf || data.timeframe || '15m',
      side: r.d === 1 ? 'BUY' : 'SELL',
      entry: r.e, stop: r.sl, target: r.tg, ltp: r.l,
      pnl_pct: Number(r.c || 0),
      bars: r.b,
      status: STATUS[Number(r.st || 0)] || 'running',
      signal_time: r.t || '',
      dead: dead.has(symbol),
      /* v4 marks rows where the strategy's own rules produce something odd —
         "wide-stop" (structure stop >20% from entry, usually an option) and
         "tgt-floor" (a short's 1:3 target clamped to 0.05). The rule is not
         changed silently; the row just says so. */
      flags: String(r.fl || '').trim().split(/\s+/).filter(Boolean),
    };
    return attachHL(Object.assign(base, classify(symbol, master)), optionHL);
  });

  /* v4 reports what it refused to scan and why. A symbol missing from this
     list and from the rows is a bug; a symbol in `skipped` is the engine
     telling the truth about the data. `error` is set when the engine wrote
     nothing because it had no symbol list — shown, never swallowed. */
  const skipped = Array.isArray(data.skipped) ? data.skipped : [];
  const skipBy = {};
  for (const k of skipped) skipBy[k.why || 'unknown'] = (skipBy[k.why || 'unknown'] || 0) + 1;
  return { rows, meta: {
    updated: data.updated || '', file, mtime, count: rows.length,
    build: data.build || 'v3 (pre-fix: 60m rows and fictional symbols carry the chart symbol\'s data)',
    chart: data.chart || null, list: data.list ?? null,
    skipped: skipped.length, skipped_by: skipBy, skipped_sample: skipped.slice(0, 40),
    error: data.error || null,
    flagged: rows.filter((x) => x.flags && x.flags.length).length,
  } };
}

/* ── routes ───────────────────────────────────────────────────────────────── */

module.exports = function mountAmiSignals(app, deps = {}) {
  const optionHL = typeof deps.optionHL === 'function' ? deps.optionHL : null;
  app.get('/api/ami-signals', (req, res) => {
    const q = req.query || {};
    const { rows, meta } = loadRows(optionHL);
    const text = String(q.q || '').trim().toUpperCase();
    const pick = (name, value) => !name || name === 'all' || name === value;

    let out = rows.filter((r) =>
      pick(q.segment, r.segment) &&
      pick(q.timeframe, r.timeframe) &&
      pick(q.status, r.status) &&
      pick(q.opt_type, r.opt_type) &&
      pick(q.moneyness, r.moneyness) &&
      (!q.side || q.side === 'all' || String(q.side).toUpperCase() === r.side) &&
      (!q.underlying || q.underlying === r.underlying) &&
      (!q.expiry || q.expiry === r.expiry) &&
      (!text || r.symbol.toUpperCase().includes(text)) &&
      (q.min_pnl == null || q.min_pnl === '' || r.pnl_pct >= Number(q.min_pnl)) &&
      (q.max_bars == null || q.max_bars === '' || Number(r.bars || 0) <= Number(q.max_bars)) &&
      (q.hide_dead !== 'true' || !r.dead)
    );

    const want = String(q.sort || 'bars');
    const key = (out.length && want in out[0]) ? want : 'bars';
    const desc = q.desc === 'true';
    out.sort((a, b) => {
      const x = a[key], y = b[key];
      if (x == null) return 1;
      if (y == null) return -1;
      const c = typeof x === 'string' ? x.localeCompare(y) : x - y;
      return desc ? -c : c;
    });

    const bySegment = {}, byTimeframe = {};
    for (const r of rows) {
      bySegment[r.segment] = (bySegment[r.segment] || 0) + 1;
      byTimeframe[r.timeframe] = (byTimeframe[r.timeframe] || 0) + 1;
    }

    res.json({
      meta: Object.assign({}, meta, {
        shown: out.length, by_segment: bySegment, by_timeframe: byTimeframe,
        hl: optionHL
          ? { wired: true, withHl: rows.filter((r) => r.hl).length,
              note: 'day high/low of the option itself. Index options come from the live tick stream; '
                  + 'stock options from the chain sweep, which re-reads each stock about once every 14 '
                  + 'minutes — a level inside that range was not necessarily traded.' }
          : { wired: false, withHl: 0, note: 'no high/low source was supplied to this module' },
      }),
      rows: out.slice(0, Number(q.limit || 3000)),
    });
  });

  app.get('/api/ami-signals/facets', (_req, res) => {
    const { rows } = loadRows(null);
    const unders = [...new Set(rows.map(r => r.underlying).filter(Boolean))].sort();
    const seen = new Map();
    rows.forEach(r => { if (r.expiry) seen.set(r.expiry, r.expiry_label); });
    const tfs = [...new Set(rows.map(r => r.timeframe))].sort();
    res.json({
      underlyings: unders,
      expiries: [...seen.entries()].sort().map(([code, label]) => ({ code, label })),
      timeframes: tfs,
    });
  });

  /* Which symbols the feed actually serves.
   *
   * AmiBroker writes alive_symbols.txt on every run — one line per symbol that
   * carried usable bars. Everything in the watch-list universe that is missing
   * from it is a symbol the feed does not serve, and those are written back to
   * options/dead_symbols.txt so the page can grey them out. */
  app.get('/api/ami-signals/coverage', (_req, res) => {
    /* v4 knows exactly what it scanned and what it refused, and says why.
       Answer from that rather than re-deriving it against dashboard_universe.csv
       — the file that still lists 50 ITC strikes which do not exist. */
    try {
      const sf = readSignalFile();
      if (/^v4/.test(String((sf.data && sf.data.build) || ''))) {
        const sk = Array.isArray(sf.data.skipped) ? sf.data.skipped : [];
        const by = {};
        for (const k of sk) by[k.why || 'unknown'] = (by[k.why || 'unknown'] || 0) + 1;
        const deadList = sk.map(k => k.s);
        let wrote = false;
        try { fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), deadList.join('\n') + '\n'); wrote = true; } catch (_) {}
        const list = Number(sf.data.list) || 0;
        return res.json({
          ok: true, source: 'engine (' + sf.data.build + ')',
          universe: list, alive: Math.max(0, list - sk.length), dead: sk.length,
          dead_by_reason: by, dead_list_written: wrote,
          alive_file_found: true, sample_dead: deadList.slice(0, 40),
          note: 'Counts come from the v4 engine itself: `universe` is the symbol list it read, '
              + '`dead` the entries it refused. not-in-database = AmiBroker has no such ticker; '
              + 'too-few-bars = the ticker exists but has under 60 bars, usually a data-feed gap.',
        });
      }
    } catch (_) { /* fall through to the pre-v4 method */ }

    const readLines = (file) => {
      try {
        return fs.readFileSync(file, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      } catch (_) { return []; }
    };

    const alive = new Set(readLines(path.join(EXPORT_DIR, 'alive_symbols.txt')));

    // the universe is whatever was imported into AmiBroker
    const uniFile = path.join(EXPORT_DIR, 'options', 'dashboard_universe.csv');
    let universe = [];
    try {
      const lines = fs.readFileSync(uniFile, 'utf8').split(/\r?\n/).filter(Boolean);
      universe = lines.slice(1).map(l => l.split(',')[0].trim()).filter(Boolean);
    } catch (_) { universe = [...alive]; }

    const dead = universe.filter(s => !alive.has(s));

    let wrote = false;
    try {
      fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), dead.join('\n') + '\n');
      wrote = true;
    } catch (_) {}

    const bucket = (s) => {
      const m = OPT_RE.exec(s);
      if (m) return INDEX_NAMES.has(m[1]) ? 'index_option' : 'stock_option';
      return /1!$/.test(s) ? 'future' : 'stock';
    };
    const deadBy = {};
    dead.forEach(s => { const b = bucket(s); deadBy[b] = (deadBy[b] || 0) + 1; });

    res.json({
      ok: true,
      universe: universe.length,
      alive: universe.length - dead.length,
      dead: dead.length,
      dead_by_type: deadBy,
      dead_list_written: wrote,
      alive_file_found: alive.size > 0,
      sample_dead: dead.slice(0, 40),
    });
  });

  /* ── candles for one symbol ─────────────────────────────────────────────
     AmiBroker's exported CSVs are the preferred source and there is a reason
     it is not the live database: the database holds 200 bars per symbol — on
     2026-09-20 that was 12:21 to 15:30 of a single session — while the exported
     CSVs carry 1-3 months of 5-minute bars. The export is the deeper history
     even though it is the older file, so it wins, and the response always says
     which source answered and how stale it is rather than leaving the page to
     assume it is looking at something live.

     When there is no CSV the caller's fallback runs (daily bars from the
     bot's own source). That is a DIFFERENT timeframe, not a patched-up version
     of the same one, so it is labelled as such and never silently mixed into
     the same series. */
  const CSV_CACHE = new Map();   // symbol -> { mtime, rows }

  function readCandlesCsv(symbol) {
    if (!AMI.enabled) return null;
    const file = path.join(EXPORT_DIR, symbol + '.csv');
    let st;
    try { st = fs.statSync(file); } catch (_) { return null; }
    const hit = CSV_CACHE.get(symbol);
    if (hit && hit.mtime === st.mtimeMs) return { file, mtimeMs: st.mtimeMs, rows: hit.rows };

    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
    const lines = text.split(/\r?\n/);
    const head = (lines[0] || '').split(',').map(h => h.trim().toLowerCase());
    const ix = (n) => head.indexOf(n);
    const iT = ix('datetime') >= 0 ? ix('datetime') : ix('date');
    const iO = ix('open'), iH = ix('high'), iL = ix('low'), iC = ix('close'), iV = ix('volume');
    if (iT < 0 || iO < 0 || iH < 0 || iL < 0 || iC < 0) return null;

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const L = lines[i];
      if (!L) continue;
      const p2 = L.split(',');
      /* The export writes local IST wall-clock with no zone. Parsing it as UTC
         and stating that is honest; guessing a zone here would shift every bar
         by 5.5 hours and the shift would be invisible on the chart. */
      const t = Date.parse(String(p2[iT] || '').trim().replace(' ', 'T') + 'Z');
      const o = +p2[iO], h = +p2[iH], l = +p2[iL], c = +p2[iC];
      const v = iV >= 0 ? +p2[iV] : null;
      if (!isFinite(t) || !isFinite(o) || !isFinite(h) || !isFinite(l) || !isFinite(c)) continue;
      rows.push({ t, o, h, l, c, v: isFinite(v) ? v : null });
    }
    rows.sort((a, b) => a.t - b.t);
    CSV_CACHE.set(symbol, { mtime: st.mtimeMs, rows });
    return { file, mtimeMs: st.mtimeMs, rows };
  }

  /* Bar spacing read back off the data rather than assumed. A file whose name
     says 5min but whose bars are 1 minute apart would otherwise be described
     wrongly on screen. */
  function inferIntervalMin(rows) {
    if (rows.length < 3) return null;
    const gaps = new Map();
    for (let i = 1; i < Math.min(rows.length, 400); i++) {
      const g = Math.round((rows[i].t - rows[i - 1].t) / 60000);
      if (g > 0 && g <= 1440) gaps.set(g, (gaps.get(g) || 0) + 1);
    }
    let best = null, n = 0;
    for (const [g, c] of gaps) if (c > n) { best = g; n = c; }
    return best;
  }

  app.get('/api/stock/candles', async (req, res) => {
    try {
      const symbol = String(req.query.symbol || req.query.q || '').trim().toUpperCase();
      if (!symbol) return res.status(400).json({ ok: false, error: 'symbol required' });
      const limit = Math.min(5000, Math.max(20, parseInt(req.query.limit, 10) || 1500));

      const csv = readCandlesCsv(symbol);
      if (csv && csv.rows.length) {
        const rows = csv.rows.slice(-limit);
        const ageMin = Math.round((Date.now() - csv.mtimeMs) / 60000);
        const iv = inferIntervalMin(csv.rows);
        return res.json({
          ok: true, symbol,
          source: 'amibroker-export',
          sourceLabel: 'AmiBroker export',
          file: path.basename(csv.file),
          intervalMin: iv,
          bars: rows.length, totalBars: csv.rows.length,
          first: csv.rows[0].t, last: csv.rows[csv.rows.length - 1].t,
          fileAgeMin: ageMin,
          stale: ageMin > 24 * 60,
          note: `${csv.rows.length} bars of ${iv ? iv + '-minute' : 'unknown-interval'} data from AmiBroker's CSV export. `
              + `The file was written ${ageMin >= 60 ? Math.round(ageMin / 60) + ' hour(s)' : ageMin + ' minute(s)'} ago, `
              + `so the last bar is only as fresh as the last export run — this is not a live feed.`,
          timeNote: 'Bar times are the export\'s own IST wall-clock, shown as written.',
          candles: rows,
        });
      }

      if (typeof deps.candleFallback === 'function') {
        const fb = await deps.candleFallback(symbol, limit);
        if (fb && fb.candles && fb.candles.length) {
          return res.json({ ok: true, symbol, ...fb,
            note: (fb.note ? fb.note + ' ' : '')
              + (AMI.enabled ? 'AmiBroker has no exported CSV for this symbol, so this came from the fallback source instead — a different timeframe, not the same series continued.' : 'AmiBroker is temporarily disabled; these candles use the stated fallback source and timeframe.') });
        }
      }

      res.json({
        ok: false, symbol,
        error: 'no candles for this symbol',
        reason: AMI.enabled ? 'NO_CSV' : 'AMIBROKER_TEMPORARILY_DISABLED',
        detail: AMI.enabled
          ? `AmiBroker has exported no ${symbol}.csv, and the fallback returned nothing. `
            + `The export only covers symbols that have been charted in AmiBroker — see /api/ami-signals/coverage.`
          : 'AmiBroker is temporarily disabled, and the non-Ami fallback has no candles for this symbol.',
      });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  /* Which symbols the chart tab can actually draw, so the UI can say so up
     front instead of failing per symbol. */
  app.get('/api/stock/candles/available', (_req, res) => {
    if (!AMI.enabled) return res.json({ ok:true, disabled:true, reason:'AMIBROKER_TEMPORARILY_DISABLED', symbols:[], count:0 });
    try {
      const files = fs.readdirSync(EXPORT_DIR).filter(f => /\.csv$/i.test(f) && !f.startsWith('_'));
      const syms = files.map(f => f.replace(/\.csv$/i, ''))
        .filter(s => !/^(dashboard_universe|diag|symbol_audit|bars_|layout_strikes|fresh_check)/i.test(s));   // layout_strikes_*.csv and fresh_check.csv are Claude's AmiBroker tool files, not candles
      res.json({ ok: true, count: syms.length, symbols: syms.sort(), dir: EXPORT_DIR });
    } catch (e) { res.json({ ok: false, error: e.message }); }
  });

  app.get('/api/ami-signals/health', (_req, res) => {
    const { meta } = loadRows();
    res.json({
      ok: Boolean(meta.file),
      export_dir: EXPORT_DIR,
      file: meta.file,
      age_seconds: meta.mtime ? Math.round((Date.now() - meta.mtime) / 1000) : null,
      signals: meta.count,
      data_bar: meta.updated,
      build: meta.build || null,
      chart: meta.chart || null,
      list: meta.list || null,
      skipped: meta.skipped || 0,
      skipped_by: meta.skipped_by || {},
      flagged: meta.flagged || 0,
      error: meta.error || null,
    });
  });

  console.log(AMI.enabled ? `[ami-signals] mounted — reading ${EXPORT_DIR}` : '[ami-signals] detached; non-Ami candle fallback retained');
};

/* ── AmiBroker's own view of an index, for other engines (gamma-blast-v2) ──
   Only a v4 file counts (v3 carried the chart symbol's data on 60m and fictional
   rows), and only a fresh one. Returns bias in -1..1 from the RUNNING 5m/15m
   signals on the index or its near future. Never throws. */
const _IDX_SYM = {
  NIFTY: /^(NSE:)?NIFTY(1!)?$/i,
  BANKNIFTY: /^(NSE:)?BANKNIFTY(1!)?$/i,
  SENSEX: /^(BSE:)?SENSEX(1!)?$/i,
};
/* 03-10-2026: the same parsed rows for ami-feed.js (AmiBroker signals into the bot's score / alerts) */
module.exports.loadRows = (optionHL) => loadRows(optionHL);
module.exports.indexView = function indexView(inst, opts = {}) {
  if (!AMI.enabled) return { usable:false, disabled:true, reason:'AMIBROKER_TEMPORARILY_DISABLED', rows:[] };
  try {
    const re = _IDX_SYM[String(inst || '').toUpperCase()];
    if (!re) return { usable: false, reason: 'no AmiBroker symbol for ' + inst };
    const { rows, meta } = loadRows(null);
    const isV4 = /^v4/.test(String(meta.build || ''));
    const ageSec = meta.mtime ? Math.round((Date.now() - meta.mtime) / 1000) : null;
    const maxAge = Number(opts.maxAgeSec || 900);
    const mine = rows.filter((r) => re.test(r.symbol) && (r.timeframe === '5m' || r.timeframe === '15m'));
    const out = mine.map((r) => ({ symbol: r.symbol, tf: r.timeframe, side: r.side, status: r.status, bars: r.bars }));
    if (!isV4) return { usable: false, reason: 'signals.json is not v4', rows: out };
    if (ageSec == null || ageSec > maxAge) return { usable: false, reason: `signals.json is ${ageSec == null ? '?' : Math.round(ageSec / 60)} min old`, rows: out };
    const run = mine.filter((r) => r.status === 'running');
    if (!run.length) return { usable: false, reason: 'no running 5m/15m signal on ' + inst, rows: out };
    let w = 0, s = 0;
    for (const r of run) { const wt = r.timeframe === '15m' ? 1.5 : 1; w += wt; s += wt * (r.side === 'BUY' ? 1 : -1); }
    return { usable: true, bias: +(s / w).toFixed(2), reason: null, rows: out, ageSec };
  } catch (e) { return { usable: false, reason: e.message }; }
};
