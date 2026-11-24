/**
 * fno-suite.js — F&O SUITE page (/fno-suite.html): the owner's "all feature screener + AI bot"
 * board over EXISTING bot routes. No vendor, no new data — one place to run every screen the
 * bot already measures, and to read the AI-agent pipeline.
 *
 * Tabs:
 *   1. SCREEN          GET /api/iv-oi-ema/table — the 11-factor signal rows, filtered/sorted
 *                      client-side on the sent values only (side, sector, min score, kind, text).
 *                      The natural-language screener (/screener.html, POST /api/screener/run) is
 *                      linked, not re-built.
 *   2. LOTS & EXPIRY  GET /api/fo-lots — 213 F&O stocks × OCT/NOV/DEC lot sizes (S1, static,
 *                      0 Dhan calls).
 *   3. EARNINGS       GET /api/earnings-calendar — NSE filings-based result dates (S1, read-only).
 *   4. AI AGENTS      GET /api/agents + /api/agents/trades — the 5-stage pipeline (news → impact →
 *                      signal → risk → executor) with its disclosed params, and the PAPER ledger.
 *
 * Rules (standing): values shown exactly as sent; null/undefined/empty → an em dash, never 0;
 * GET only (the one POST on this page is the NL-screener link, which the docs say changes no
 * state); PAPER ONLY — no live order exists here; fixtures read only on 404/503, badged SAMPLE.
 * The "feature map" strip states which InvestingPro-style features the bot covers and which are
 * vendor-only — vendor-only rows say so, they are not claimed.
 *
 * Node: module.exports for test/ui-fno-suite.test.js. Browser: window.FnoSuite.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FnoSuite = api;
}(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var DASH = '—';
  var RUPEE = '₹';

  var RO = [
    { key: 'screen', path: '/api/iv-oi-ema/table', fixture: '/fixtures/fno-suite-screener.json', code: 'NO_TABLE' },
    { key: 'lots', path: '/api/fo-lots', fixture: '/fixtures/fno-suite-lots.json', code: 'NO_LOTS' },
    { key: 'earnings', path: '/api/earnings-calendar', fixture: '/fixtures/fno-suite-earnings.json', code: 'NO_EARNINGS' },
    { key: 'agents', path: '/api/agents', fixture: '/fixtures/fno-suite-agents.json', code: 'NO_AGENTS' }
  ];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function dash(v) { return (v === null || v === undefined || v === '') ? DASH : String(v); }
  function num(v) { return isNum(v) ? String(v) : DASH; }
  function pct(v) { return isNum(v) ? String(v) + '%' : DASH; }
  function rs(v) { return isNum(v) ? RUPEE + v.toLocaleString('en-IN') : DASH; }
  function useFixture(status) { return status === 404 || status === 503; }

  /* ── shared row bits ──────────────────────────────────────────────────── */
  function sideChips(side, waitReasons) {
    var w = (waitReasons && waitReasons.length) ? ' ' + esc(waitReasons.length) + ' gate(s) not passed' : '';
    if (side === 'CALL') return '<span class="uik-side uik-side-call">CALL</span>';
    if (side === 'PUT') return '<span class="uik-side uik-side-put">PUT</span>';
    return '<span class="uik-side uik-side-wait" title="' + esc(w) + '">WAIT</span>';
  }
  function scoreCell(sc) {
    if (!sc || !isNum(sc.shown)) return '<span class="mut">' + DASH + '</span>';
    return '<b class="num">' + sc.shown + '</b>/' + num(sc.rawMax != null ? sc.rawMax : 10)
      + ' <span class="mut">' + esc(sc.sign || '±') + '</span>';
  }

  /* ── tab 1: screen ─────────────────────────────────────────────────────── */
  /* Client-side filters on values the route already sent; nothing is recomputed. */
  function screenRows(body, f) {
    var rows = (body && Array.isArray(body.rows)) ? body.rows.slice() : [];
    f = f || {};
    var q = String(f.q || '').trim().toUpperCase();
    var minScore = f.minScore != null && String(f.minScore) !== '' ? Number(f.minScore) : null;
    return rows.filter(function (r) {
      if (f.side && r.side !== f.side) return false;
      if (f.kind && r.kind !== f.kind) return false;
      if (f.sector && String(r.sector || '') !== f.sector) return false;
      if (isNum(minScore) && !(isNum(r.score && r.score.shown) && r.score.shown >= minScore)) return false;
      if (q && (String(r.symbol || '').toUpperCase().indexOf(q) < 0 &&
                String(r.name || '').toUpperCase().indexOf(q) < 0)) return false;
      return true;
    }).sort(function (a, b) {
      if (f.sort === 'score') return ((b.score && isNum(b.score.shown) ? b.score.shown : -1) - (a.score && isNum(a.score.shown) ? a.score.shown : -1));
      if (f.sort === 'vol') return ((b.volX && b.volX.value) - (a.volX && a.volX.value)) || 0;
      return String(a.symbol || '').localeCompare(String(b.symbol || ''));
    });
  }
  function sectorsOf(body) {
    var s = [];
    ((body && body.rows) || []).forEach(function (r) { if (r.sector && s.indexOf(r.sector) < 0) s.push(r.sector); });
    return s.sort();
  }
  function screenHtml(body, src, f) {
    f = f || {};
    if (!body || body.ok === false) {
      return '<div class="errbox">' + esc((body && (body.error || body.code) || 'no answer'))
        + (src === 'fixture' ? ' <b class="pill pill-warn">SAMPLE</b> fixture shape, not a measurement' : ' — the scanner has not built a table yet (first finalized candles).') + '</div>';
    }
    var rows = screenRows(body, f);
    var h = (src === 'fixture' ? '<div class="mu"><b class="pill pill-warn">SAMPLE</b> fixture shape, not a measurement</div>' : '') + '<div class="fno-filter">'
      + '<select id="fsSide"><option value="">side: all</option><option>CALL</option><option>PUT</option><option>WAIT</option></select>'
      + '<select id="fsKind"><option value="">kind: all</option><option value="stock">stock</option><option value="index">index</option></select>'
      + '<select id="fsSector"><option value="">sector: all</option>'
      + sectorsOf(body).map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join('') + '</select>'
      + '<input type="number" id="fsMin" min="0" max="10" placeholder="min score">'
      + '<input type="search" id="fsQ" placeholder="search symbol …">'
      + '<span class="mut num" id="fsCount">' + rows.length + ' / ' + body.rows.length + ' rows</span>'
      + '</div>';
    if (!rows.length) {
      h += '<div class="mu">No row passes the filter' + (f.q ? ' (' + esc(f.q) + ')' : '') + '. The values above are shown exactly as the route sent them.</div>';
      return h;
    }
    h += '<div class="fno-tblwrap"><table class="fno-tbl"><thead><tr>'
      + '<th>Symbol</th><th>Side</th><th>Score</th><th>IV %ile</th><th>OI</th><th>Vol ×</th><th>VWAP</th><th>Sector</th><th>Spot</th><th>Potential</th><th>Flags</th><th>Stale</th>'
      + '</tr></thead><tbody>';
    rows.slice(0, 100).forEach(function (r) {
      var vwap = r.vwap && (isNum(r.vwap.value) ? r.vwap.value : r.vwap.side || DASH);
      var iv = r.iv && isNum(r.iv.pctile) ? r.iv.pctile + '%' : DASH;
      var oi = r.oi && r.oi.pct != null ? r.oi.pct + '%' : DASH;
      var vol = r.volX && isNum(r.volX.value) ? r.volX.value + '×' : DASH;
      h += '<tr>'
        + '<td class="sym"><button type="button" data-sym="' + esc(r.symbol) + '">' + esc(r.symbol) + '</button>'
        + (r.kind === 'index' ? ' <span class="pill">INDEX</span>' : '') + '</td>'
        + '<td>' + sideChips(r.side, r.waitReasons) + '</td>'
        + '<td>' + scoreCell(r.score) + '</td>'
        + '<td class="num">' + iv + '</td><td class="num">' + oi + '</td><td class="num">' + vol + '</td><td class="num">' + dash(vwap) + '</td>'
        + '<td>' + esc(r.sector || DASH) + '</td>'
        + '<td class="num">' + num(r.spot) + '</td>'
        + '<td class="num">' + num(r.potential) + '</td>'
        + '<td class="mut">' + esc((r.flags || []).join(', ') || DASH) + '</td>'
        + '<td>' + (r.stale ? '<span class="pill pill-warn" title="age ' + num(r.ageSec != null ? r.ageSec + ' s' : null) + '">STALE</span>' : '') + '</td>'
        + '</tr>';
    });
    h += '</tbody></table></div>';
    if (rows.length > 100) h += '<div class="mut">Showing the first 100 of ' + rows.length + ' filtered rows — narrow the filter to see the rest.</div>';
    return h;
  }

  /* ── tab 2: lots & expiry ──────────────────────────────────────────────── */
  function lotsHtml(body, src) {
    if (!body || body.ok === false) {
      return '<div class="errbox">' + esc((body && (body.error || body.code) || 'no answer'))
        + (src === 'fixture' ? ' <b class="pill pill-warn">SAMPLE</b>' : '') + '</div>';
    }
    var rows = body.stocks || [];
    var cols = ['OCT_26', 'NOV_26', 'DEC_26'];
    var h = '<div class="fno-filter"><input type="search" id="flQ" placeholder="search symbol …">'
      + '<span class="mut num" id="flCount">' + rows.length + ' stocks · as of ' + esc(body.asOf || DASH) + '</span></div>';
    if (!rows.length) return h + '<div class="mu">No lot-size data (route: ' + esc(RO[1].path) + ').</div>';
    h += '<div class="fno-tblwrap"><table class="fno-tbl"><thead><tr><th>Symbol</th><th>Name</th>'
      + cols.map(function (c) { return '<th>' + esc(c.replace('_', '-')) + '</th>'; }).join('')
      + '</tr></thead><tbody>';
    rows.forEach(function (r) {
      h += '<tr><td class="sym">' + esc(r.symbol) + '</td><td class="mut">' + esc(r.name || DASH) + '</td>'
        + cols.map(function (c) { return '<td class="num right">' + num(r[c]) + '</td>'; }).join('') + '</tr>';
    });
    h += '</tbody></table></div>';
    h += '<div class="mut">Lot size = shares per contract option, from the NSE market-lots sheet (S1, 0 Dhan calls). '
      + 'Blank cell = that month’s contract is not listed — ' + DASH + ', not 0.</div>';
    return h;
  }

  /* ── tab 3: earnings calendar ──────────────────────────────────────────── */
  function earnHtml(body, src) {
    if (!body || body.ok === false) {
      return '<div class="errbox">' + esc((body && (body.error || body.code) || 'no answer'))
        + (src === 'fixture' ? ' <b class="pill pill-warn">SAMPLE</b>' : '') + '</div>';
    }
    var rows = (body.stocks || []).slice().sort(function (a, b) { return String(a.earningsDate || '').localeCompare(String(b.earningsDate || '')); });
    var today = body.today || null;
    var h = '<div class="fno-filter"><input type="search" id="feQ" placeholder="search symbol / subject …">'
      + '<label class="mut"><input type="checkbox" id="feUpcoming"> upcoming only</label>'
      + '<span class="mut num" id="feCount">' + rows.length + ' filings' + (body.asOf ? ' · as of ' + esc(body.asOf) : '') + '</span></div>';
    if (!rows.length) return h + '<div class="mu">No earnings-calendar rows yet (S1 builds it from the NSE filings feed).</div>';
    h += '<div class="fno-tblwrap"><table class="fno-tbl"><thead><tr><th>Date</th><th>Symbol</th><th>Name</th><th>Subject</th><th>Source</th></tr></thead><tbody>';
    rows.slice(0, 100).forEach(function (r) {
      h += '<tr><td class="num">' + esc(r.earningsDate || DASH) + '</td>'
        + '<td class="sym">' + esc(r.symbol) + '</td><td class="mut">' + esc(r.name || DASH) + '</td>'
        + '<td class="mut">' + esc(r.subject || DASH) + '</td>'
        + '<td><a href="' + esc(r.sourceUrl || '#') + '" target="_blank" rel="noopener">NSE</a></td></tr>';
    });
    h += '</tbody></table></div>';
    if (rows.length > 100) h += '<div class="mut">Showing the first 100 of ' + rows.length + ' — search narrows the list.</div>';
    return h;
  }

  /* ── tab 4: AI agents pipeline + PAPER ledger ─────────────────────────── */
  var STAGES = ['news', 'impact', 'signal', 'risk', 'executor'];
  function agentsHtml(body, trades, src) {
    if (!body || body.ok === false) {
      return '<div class="errbox">' + esc((body && (body.error || body.code) || 'no answer'))
        + (src === 'fixture' ? ' <b class="pill pill-warn">SAMPLE</b>' : ' — the agents engine is not mounted on this boot.') + '</div>';
    }
    var mode = body.mode || 'PAPER';
    var h = '<div class="fno-ai"><div class="fno-ai-hd">'
      + '<span class="pill ' + (mode === 'PAPER' ? 'pill-ok' : 'pill-bad') + '">' + esc(mode) + ' ONLY</span> '
      + '<span class="mut">5-stage pipeline — news deal → impact → 11-factor signal → 9-check risk gate → paper executor. No live order exists.</span></div>';
    var ag = body.agents || {};
    var stageHtml = STAGES.map(function (k) {
      var a = ag[k];
      if (!a) return '<span class="fno-stage"><b>' + esc(k) + '</b> ' + DASH + '</span>';
      var out = a.output || {};
      var detail = k === 'news' ? (isNum(out.events) ? out.events + ' events' : DASH)
        : k === 'impact' ? (isNum(out.analyzed) ? out.analyzed + ' analyzed' : DASH)
        : k === 'signal' ? (Object.keys(out).join(', ') || DASH)
        : k === 'risk' ? (out.NIFTY && out.NIFTY.go ? 'GO' : 'HOLD/NO-GO')
        : ((out.open && out.open.length) ? out.open.length + ' open' : 'standby');
      return '<span class="fno-stage ' + (a.state === 'ACTIVE' ? 'on' : '') + '"><b>' + esc(a.name || k) + '</b> '
        + '<span class="pill ' + (a.state === 'ACTIVE' ? 'pill-ok' : a.state === 'STANDBY' ? '' : 'pill-warn') + '">' + esc(a.state) + '</span> '
        + '<span class="mut">' + esc(detail) + '</span></span>';
    }).join('');
    h += '<div class="fno-stages">' + stageHtml + '</div>';
    /* disclosed params — shown as sent, not recomputed */
    var c = body.config || {};
    h += '<div class="fno-ai-p">disclosed gate: TP ' + num(c.tpPct) + '% · SL ' + num(c.slPct) + '% · min prob '
      + num(c.minProb) + '% · max trades/day ' + num(c.maxTradesPerDay) + ' · max daily loss ' + rs(c.maxDailyLoss)
      + ' · trail @' + num(c.trailAtPct) + '% give-back ' + num(c.trailGiveback) + '%</div>';
    /* PAPER ledger */
    var ts = (trades && Array.isArray(trades.trades)) ? trades.trades : [];
    var open = ts.filter(function (t) { return !t.exit; });
    var closed = ts.filter(function (t) { return t.exit; });
    var net = closed.filter(function (t) { return isNum(t.pnl); }).reduce(function (s, t) { return s + t.pnl; }, 0);
    h += '<div class="fno-ai-ledger"><div class="kvlike"><span class="l">PAPER ledger</span><span class="v num">' + closed.length + ' closed · '
      + open.length + ' open · net ' + (closed.some(function (t) { return isNum(t.pnl); }) ? rs(net) : DASH) + '</span></div>';
    if (open.length) {
      h += '<table class="fno-tbl"><thead><tr><th>Instrument</th><th>Contract</th><th>Side</th><th>Entry</th><th>Last</th><th>Peak ×</th><th>Prob</th><th>Open</th></tr></thead><tbody>';
      open.slice(0, 10).forEach(function (t) {
        var mult = (isNum(t.last) && isNum(t.entry) && t.entry > 0) ? null : null;   /* not recomputed — peak is sent */
        h += '<tr><td class="sym">' + esc(t.inst) + '</td><td class="mut">' + esc(t.contractName || (t.strike + ' ' + (t.optionType || ''))) + '</td>'
          + '<td>' + sideChips(t.side) + '</td><td class="num">' + num(t.entry) + '</td><td class="num">' + num(t.last) + '</td>'
          + '<td class="num">' + num(t.peak) + '</td><td class="num">' + pct(t.probability) + '</td><td class="mut">' + num(t.openMins) + ' min</td></tr>';
      });
      h += '</tbody></table>';
    } else h += '<div class="mut">No open paper positions.</div>';
    h += '</div></div>';
    return h;
  }

  /* ── feature map: which InvestingPro-style feature the bot covers ─────── */
  var FEATURE_MAP = [
    { pro: 'Custom screening / custom ratios', ours: 'NL screener on held data', at: '/screener.html', status: 'covered' },
    { pro: 'Stock alerts', ours: '2X/5X + milestone alerts, inbox only', at: '/alerts.html', status: 'covered' },
    { pro: 'Key insights / AI summaries', ours: 'AI agents pipeline + Gujarati reports', at: '/agents.html', status: 'covered' },
    { pro: 'Segment results', ours: 'NSE filings feed + results watch', at: '/results-watch.html', status: 'covered' },
    { pro: 'Quick ratios / IV·OI boards', ours: 'IV·OI·EMA scanner + greeks', at: '/iv-oi-ema.html', status: 'covered' },
    { pro: 'Industry filter', ours: 'sector map (NSE industry field) filters this page', at: null, status: 'covered' },
    { pro: 'Follow / multiple watchlists', ours: 'F&O live watchlist + option watchlist', at: '/watchlists.html', status: 'covered' },
    { pro: 'Search everywhere', ours: 'stock view + cross-page links (?q=)', at: '/stock.html', status: 'covered' },
    { pro: 'Email / phone push delivery', ours: 'removed from the program — inbox only', at: null, status: 'not-available' },
    { pro: 'Fundamental charts (peer comparison)', ours: 'vendor (InvestingPro) only — not rebuilt here', at: null, status: 'vendor-only' },
    { pro: 'One-click preset filters', ours: 'not built — the NL screener covers custom ratios', at: null, status: 'not-available' }
  ];
  function featureMapHtml() {
    return '<div class="fno-fmap">' + FEATURE_MAP.map(function (f) {
      var pill = f.status === 'covered' ? '<span class="pill pill-ok">in the bot</span>'
        : f.status === 'vendor-only' ? '<span class="pill pill-warn">vendor-only</span>'
          : '<span class="pill">not available</span>';
      var link = f.at ? ' <a href="' + f.at + '" class="go">' + esc(f.at.replace('/.html', '.html')) + ' →</a>' : '';
      return '<div class="fmap-row"><b>' + esc(f.pro) + '</b> <span class="mut">' + esc(f.ours) + '</span> ' + pill + link + '</div>';
    }).join('') + '</div>';
  }

  return {
    RO: RO,
    esc: esc, dash: dash, num: num, rs: rs, pct: pct,
    useFixture: useFixture,
    screenRows: screenRows, sectorsOf: sectorsOf,
    screenHtml: screenHtml, lotsHtml: lotsHtml, earnHtml: earnHtml, agentsHtml: agentsHtml,
    featureMapHtml: featureMapHtml,
    FEATURE_MAP: FEATURE_MAP
  };
}));
