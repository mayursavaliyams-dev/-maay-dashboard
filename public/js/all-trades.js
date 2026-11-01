/* ═══════════════════════════════════════════════════════════════════════════
   ALL TRADES — one master view of every PAPER trade across engines (P0 TASK A).
   Read-only page: GET only, cache:'no-store', one INDEPENDENT fetch per route
   (a 404 / 500 on one engine must not blank the others). No POST, no Dhan,
   no live Save/Enable control.

   TEST CONTRACT (test/ui-all-trades.test.js): everything between
   // AT::SLICE-START and // AT::SLICE-END is ONE self-contained block of pure
   logic — no document, no window, no timers — so a node vm can slice it, run
   it with a mocked fetch, and grab the functions off `this.__` (same pattern
   as test/ui-alert-scorecard.test.js). The DOM wiring below the END marker is
   NOT part of the slice.

   Shapes were probed live 2026-10-27 (snapshots under
   backups/p0-2026-10-27/).  null / undefined → "—" (never 0); a figure the
   engine does not carry stays "—" and says why.
   ═══════════════════════════════════════════════════════════════════════════ */

/* AT::SLICE-START */
'use strict';

/* ROUTES — the routes the page reads, in display order.  Each is an
   independent GET; one route's failure must not reject the others. */
var ROUTES = [
  { k: 'agents',   label: 'AI Agents',    url: '/api/agents' },
  { k: 'agentsTx', label: 'Agent Ledger', url: '/api/agents/trades' },
  { k: 'pop',      label: 'PoP Seller',   url: '/api/pop/status' },
  { k: 'bounce',   label: 'Bounce',       url: '/api/bounce/status' },
  { k: 'strangle', label: 'Strangle',     url: '/api/strangle/status' },
  { k: 'gamma',    label: 'Gamma Blast',  url: '/api/gamma-blast/status' },
  { k: 'signal',   label: 'Signal Paper', url: '/api/signal-paper/status' },
  { k: 'positions',label: 'Positions',    url: '/api/positions' },
  { k: 'gate',     label: 'Paper Gate',   url: '/api/paper/gate' }
];

/* one independent GET per route; a failure lands on that route's slot as
   OFFLINE and never rejects the Promise.all, so the other engines still
   render (item 8).  cache:'no-store' everywhere — a stale tab must not
   re-use a cached engine read. */
async function loadAll() {
  var out = {};
  await Promise.all(ROUTES.map(async function (r) {
    try {
      var res = await fetch(r.url, { cache: 'no-store' });
      var body = null;
      try { body = await res.json(); } catch (_) { /* non-JSON → the read failed; last good state stays */ }
      if (!res.ok || !body || body.ok === false) throw new Error('HTTP ' + res.status + ' ' + (body && body.error ? body.error : ''));
      out[r.k] = { ok: true, status: 'LIVE', data: body, lastGood: Date.now(), generatedAt: body.generatedAt != null ? body.generatedAt : null };
    } catch (e) {
      out[r.k] = { ok: false, status: 'OFFLINE', error: String((e && e.message) || e).slice(0, 160), data: null, lastGood: null, generatedAt: null };
    }
  }));
  return out;
}

/* ── small value helpers ─────────────────────────────────────────────────────
   Every API-derived number flows through num(): null/undefined/''/NaN read as
   UNKNOWN and render "—" (never 0).  The escape helper matches the signature
   already in opt-watch.html / pop.html. */
var esc = function (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
};
function num(v) {
  if (v == null || v === '') return null;
  var n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function txt(v) { return v == null || v === '' ? '—' : String(v); }

/* a P&L cell: coloured +₹/−₹, or the honest "—" when the source does not
   carry a number.  `note` (the WHY it is a dash) is appended small. */
function pnlCell(v, note) {
  var n = num(v);
  if (n == null) return '<span class="dim">—</span>' + (note ? '<div class="pn-note">' + esc(note) + '</div>' : '');
  var cls = n > 0 ? 'pos' : n < 0 ? 'neg' : 'fl';
  return '<span class="' + cls + '">' + (n > 0 ? '+' : n < 0 ? '−' : '') + '₹' + Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '</span>';
}

/* IST time label.  The repo sends three shapes: real ISO (agents, pop,
   signal) → convert to IST; bare "HH:MM[:SS]" (bounce, strangle entry/exit)
   → already local/IST, labelled as sent; epoch ms (signal openedAt/closedAt)
   → convert.  Unparseable → "—", never a guessed time. */
function ist(v) {
  if (v == null || v === '') return '—';
  var s = String(v);
  if (/^[0-9]{1,2}:[0-9]{2}(:[0-9]{2})?$/.test(s)) return s + ' IST';
  var t = /^\d{13}$/.test(s) ? Number(s) : Date.parse(s);
  if (t == null || isNaN(t)) return '—';
  try {
    return new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) + ' IST';
  } catch (_) { return '—'; }
}

/* day key (YYYY-MM-DD, source's local day) from whatever date-ish value a
   row carries; null when the row has no day (it then cannot be date-filtered
   — which is the honest thing). */
function dayKey(v) {
  if (v == null || v === '') return null;
  var s = String(v);
  var m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  var t = /^\d{13}$/.test(s) ? Number(s) : Date.parse(s);
  if (!isNaN(t)) return new Date(t).toISOString().slice(0, 10);
  return null;
}

/* the repo's n<30 honesty convention (test/ui-alert-scorecard.test.js:
   "n < 30 (backend method.minN) → "— n<30"", ema-latency.js "n<30 — early"):
   a rate computed on fewer than 30 cases carries the "n<30" tag.  0 cases →
   no tag (there is no sample at all, not a small one). */
function lowN(n) {
  var c = num(n);
  if (c == null || c === 0 || c >= 30) return '';
  return ' <small class="low-n" title="fewer than 30 cases — a rate on so few is not evidence">n&lt;30</small>';
}

/* win-rate display: backend rate when the route carries one; computed
   wins/closed only when both are present; unknown → "—".  The n<30 tag is
   appended from the closed count, never from the rate itself. */
function winRate(wins, closed, backendRate) {
  var b = num(backendRate);
  if (b != null) return b + '%' + lowN(closed);
  var wc = num(closed), ww = num(wins);
  if (ww == null || wc == null || wc === 0) return '—';
  return Math.round((ww / wc) * 1000) / 10 + '%' + lowN(wc);
}
/* AT::SLICE-END */

/* ═══ the trade rows: one row object per position / closed trade / refusal ═══
   A row never invents a field the source lacks: sl/target/day stay "—" and
   the page's footnote names which engines' shapes lack them (item 5). */

/* the per-route row builders; each takes the route's DATA object and returns
   [] when the route did not answer, so one dead engine adds no rows and the
   other engines' rows still render. */

function rowsAgents(d) {
  var rows = [];
  if (!d) return rows;
  (d.open || []).forEach(function (t) {
    var known = ['last', 'entry', 'qty', 'lot'].every(function (k) { return num(t[k]) != null; });
    var u = known ? (num(t.last) - num(t.entry)) * num(t.qty) * num(t.lot) : null;
    rows.push({
      engine: 'AI Agents', status: 'OPEN',
      inst: txt(t.inst), structure: 'DIR buy (single option)', cepe: txt(t.side),
      strike: txt(t.strike), expiry: txt(t.expiryDate != null ? t.expiryDate : (t.expiry || null)),
      lotQty: txt(t.qty) + ' × ' + txt(t.lot),
      entry: txt(t.entry), entryAt: t.openedAt, last: txt(t.last),
      exit: '—', exitAt: '—', sl: null, target: null,
      pnl: u, pnlNote: known ? null : 'unrealized not computable (last/entry/qty/lot incomplete) — shown as —, not 0',
      day: dayKey(t.openedAt), source: '/api/agents', lastUpdated: 'this read', raw: t, legs: null
    });
  });
  (d.condors || []).forEach(function (t) {
    var known = ['credit', 'lastCost', 'qty', 'lot'].every(function (k) { return num(t[k]) != null; });
    var u = known ? (num(t.credit) - num(t.lastCost)) * num(t.qty) * num(t.lot) : null;
    rows.push({
      engine: 'AI Agents', status: 'OPEN',
      inst: txt(t.inst), structure: 'CONDOR (4 legs)', cepe: 'SHORT/DIR',
      strike: t.legs ? txt((t.legs.shortCE && t.legs.shortCE.strike != null ? t.legs.shortCE.strike : '—') + ' / ' + (t.legs.shortPE && t.legs.shortPE.strike != null ? t.legs.shortPE.strike : '—')) : '—',
      expiry: txt(t.expiryDate != null ? t.expiryDate : (t.expiry || null)),
      lotQty: txt(t.qty) + ' × ' + txt(t.lot),
      entry: 'credit ' + txt(t.credit), entryAt: t.openedAt, last: 'cost ' + txt(t.lastCost),
      exit: '—', exitAt: '—', sl: null, target: null,
      pnl: u, pnlNote: known ? null : 'unrealized not computable (credit/lastCost/qty/lot incomplete) — shown as —, not 0',
      day: dayKey(t.openedAt), source: '/api/agents', lastUpdated: 'this read', raw: t, legs: condorLegs(t),
      prob: num(t.probability), gateId: t.gateId, lotSource: t.lotSource, calcVersion: t.calcVersion, mode: t.mode
    });
  });
  return rows;
}

function condorLegs(t) {
  var L = t.legs || {};
  var out = ['shortCE', 'shortPE', 'wingCE', 'wingPE'].map(function (k) {
    return L[k] ? { name: k, side: txt(L[k].side), type: txt(L[k].type), strike: txt(L[k].strike), px: txt(L[k].entry),
      contractName: L[k].contractName || null, expiryDate: L[k].expiryDate || null } : null;
  }).filter(Boolean);
  return out.length ? out : null;
}

function rowsAgentsTx(d) {
  var rows = [];
  if (!d || !Array.isArray(d.trades)) return rows;
  d.trades.forEach(function (t) {
    var isC = t.kind === 'CONDOR';
    rows.push({
      engine: 'AI Agents', status: 'CLOSED',
      inst: txt(t.inst), structure: isC ? 'CONDOR (4 legs)' : 'DIR buy (single option)',
      cepe: isC ? 'SHORT/DIR' : txt(t.side),
      strike: isC
        ? txt((t.legs && t.legs.shortCE && t.legs.shortCE.strike != null ? t.legs.shortCE.strike : '—') + ' / ' + (t.legs && t.legs.shortPE && t.legs.shortPE.strike != null ? t.legs.shortPE.strike : '—'))
        : txt(t.strike),
      expiry: txt(t.expiryDate || null),
      lotQty: txt(t.qty) + ' × ' + txt(t.lot),
      entry: isC ? 'credit ' + txt(t.credit) : txt(t.entry), entryAt: t.openedAt,
      exit: isC ? txt(t.exitCost) : txt(t.exit), exitAt: t.exitAt,
      sl: null, target: null,
      pnl: num(t.pnl), pnlNote: num(t.pnl) == null ? 'pnl not in the record — shown as —, not 0' : null,
      day: dayKey(t.exitAt) || dayKey(t.openedAt), source: '/api/agents/trades', lastUpdated: ist(t.exitAt) || 'this read',
      raw: t, legs: isC ? condorLegs(t) : null,
      prob: num(t.probability), gateId: t.gateId, lotSource: t.lotSource, calcVersion: t.calcVersion, mode: t.mode,
      reason: t.reason ? txt(t.reason) : null, factors: t.factors || null, newsAligned: t.newsAligned != null ? t.newsAligned : null
    });
  });
  return rows;
}

function rowsPop(d) {
  var rows = [];
  if (!d || !Array.isArray(d.book)) return rows;
  d.book.forEach(function (b) {
    var open = b.status !== 'CLOSED';
    rows.push({
      engine: 'PoP Seller', status: open ? 'OPEN' : 'CLOSED',
      inst: txt(b.inst), structure: 'SHORT_OPTION', cepe: 'SHORT ' + txt(b.type || (b.side || '').replace('SELL_', '')),
      strike: txt(b.strike), expiry: txt(b.expiryDate || null),
      lotQty: txt(b.lot),
      entry: 'premium ' + txt(b.premium), entryAt: b.openAt,
      last: open ? txt(b.ltp) : txt(b.exitPremium),
      exit: open ? '—' : txt(b.exitPremium), exitAt: open ? null : b.exitAt,
      sl: null, target: null,
      pnl: open ? null : num(b.pnl),
      pnlNote: open ? 'open position — no realized P&L yet (exit / sl / target all —)' : (num(b.pnl) == null ? 'pnl not in the record — shown as —, not 0' : null),
      day: dayKey(open ? b.openAt : b.exitAt), source: '/api/pop/status', lastUpdated: open ? 'this read' : (ist(b.exitAt) || 'this read'),
      raw: b, legs: b.contractName ? [{ name: 'leg 1', side: txt(b.side), type: txt(b.type), strike: txt(b.strike), px: txt(b.premium), contractName: b.contractName, expiryDate: b.expiryDate || null }] : null,
      lotSource: b.lotSource, calcVersion: null, mode: b.mode, gateId: b.id != null ? ('pop-' + b.id) : null
    });
  });
  return rows;
}

function rowsBounce(d) {
  var rows = [];
  if (!d) return rows;
  (d.openPositions || []).forEach(function (p) {
    rows.push({
      engine: 'Bounce', status: 'OPEN',
      inst: txt(p.inst), structure: 'BOUNCE (option buy)', cepe: txt(p.type),
      strike: txt(p.strike), expiry: null,
      lotQty: txt(p.qty),
      entry: txt(p.entry), entryAt: p.entryAt, last: p.ltp != null ? txt(p.ltp) : '—',
      exit: '—', exitAt: null, sl: null, target: null,
      pnl: num(p.pnl),
      pnlNote: num(p.pnl) == null ? 'leg has no known P&L yet — counted in the route\'s openPnlUnknown, not shown as 0' : null,
      day: d.day ? dayKey(d.day) : null, source: '/api/bounce/status', lastUpdated: 'this read',
      raw: p, legs: null
    });
  });
  (d.recent || []).forEach(function (c) {
    rows.push({
      engine: 'Bounce', status: 'CLOSED',
      inst: txt(c.inst), structure: 'BOUNCE (option buy)', cepe: txt(c.type),
      strike: txt(c.strike), expiry: null,
      lotQty: txt(c.qty) + ' × ' + txt(c.lot),
      entry: txt(c.entry), entryAt: c.entryAt,
      exit: txt(c.exit), exitAt: c.exitAt,
      sl: null, target: null,
      pnl: num(c.pnlAbs), pnlNote: num(c.pnlAbs) == null ? 'pnlAbs absent (lot unknown) — shown as —, not 0' : null,
      day: null, source: '/api/bounce/status', lastUpdated: ist(c.exitAt) || 'this read',
      raw: c, legs: null, reason: c.reason ? txt(c.reason) : null
    });
  });
  return rows;
}

function strLegs(p) {
  var out = [];
  var add = function (l, name, side, type) {
    if (l && (l.strike != null || l.entry != null)) out.push({ name: name, side: side, type: type, strike: txt(l.strike), px: txt(l.entry), contractName: l.contractName || null, expiryDate: l.expiryDate || null });
  };
  add(p.ce, 'ce', 'SELL', 'CE');
  add(p.pe, 'pe', 'SELL', 'PE');
  add(p.ceWing, 'ceWing', 'BUY', 'CE');
  add(p.peWing, 'peWing', 'BUY', 'PE');
  return out.length ? out : null;
}

function rowsStrangle(d) {
  var rows = [];
  if (!d) return rows;
  (d.openPositions || []).forEach(function (p) {
    rows.push({
      engine: 'Strangle', status: 'OPEN',
      inst: txt(p.inst), structure: txt(p.structure || 'STRANGLE'), cepe: 'SHORT/DIR',
      strike: txt(p.ce && p.ce.strike != null ? p.ce.strike : '—') + ' / ' + txt(p.pe && p.pe.strike != null ? p.pe.strike : '—'),
      expiry: txt(p.expiry || null),
      lotQty: txt(p.qty),
      entry: 'credit ' + txt(p.credit != null ? p.credit : p.entryNet), entryAt: p.entryAt,
      last: 'net cost ' + txt(p.nowNet),
      exit: '—', exitAt: null, sl: null, target: null,
      pnl: num(p.unrealizedPnl),
      pnlNote: num(p.unrealizedPnl) == null ? (p.unrealizedPnlReason ? 'unrealized not computed — ' + p.unrealizedPnlReason : 'unrealized not computable — shown as —, not 0') : null,
      day: dayKey(p.entryAt), source: '/api/strangle/status', lastUpdated: 'this read',
      raw: p, legs: strLegs(p)
    });
  });
  (d.recent || []).forEach(function (c) {
    rows.push({
      engine: 'Strangle', status: 'CLOSED',
      inst: txt(c.inst), structure: txt(c.structure || 'STRANGLE'), cepe: 'SHORT/DIR',
      strike: txt(c.ce && c.ce.strike != null ? c.ce.strike : '—') + ' / ' + txt(c.pe && c.pe.strike != null ? c.pe.strike : '—'),
      expiry: txt(c.expiry || null),
      lotQty: txt(c.qty),
      entry: 'credit ' + txt(c.credit), entryAt: c.entryAt,
      exit: txt(c.exitPrem), exitAt: c.exitAt,
      sl: null, target: null,
      pnl: num(c.pnlAbs), pnlNote: num(c.pnlAbs) == null ? 'pnlAbs absent — shown as —, not 0' : null,
      day: dayKey(c.exitAt) || dayKey(c.entryAt), source: '/api/strangle/status', lastUpdated: ist(c.exitAt) || 'this read',
      raw: c, legs: strLegs(c), reason: c.reason ? txt(c.reason) : null
    });
  });
  return rows;
}

function rowsGamma(d) {
  var rows = [];
  if (!d) return rows;
  (d.openPositions || []).forEach(function (p) {
    var known = ['last', 'entry', 'qty', 'lot'].every(function (k) { return num(p[k]) != null; });
    rows.push({
      engine: 'Gamma Blast', status: 'OPEN',
      inst: txt(p.inst), structure: 'GAMMA BLAST (option buy)', cepe: txt(p.side),
      strike: txt(p.strike), expiry: txt(p.expiry || null),
      lotQty: txt(p.qty) + ' × ' + txt(p.lot),
      entry: txt(p.entry), entryAt: p.openedAt || p.entryAt,
      last: p.last != null ? txt(p.last) : '—',
      exit: '—', exitAt: null, sl: null, target: null,
      pnl: known ? (num(p.last) - num(p.entry)) * num(p.qty) * num(p.lot) : null,
      pnlNote: known ? null : 'unrealized not computable (last/entry/qty/lot incomplete) — shown as —, not 0',
      day: dayKey(p.openedAt || p.entryAt) || (d.today ? null : null), source: '/api/gamma-blast/status', lastUpdated: 'this read',
      raw: p, legs: null, gateId: p.gateId || null, lotSource: p.lotSource, calcVersion: p.calcVersion
    });
  });
  (d.recent || []).forEach(function (t) {
    rows.push({
      engine: 'Gamma Blast', status: 'CLOSED',
      inst: txt(t.inst), structure: 'GAMMA BLAST (option buy)', cepe: txt(t.side),
      strike: txt(t.strike), expiry: txt(t.expiry || null),
      lotQty: txt(t.qty) + ' × ' + txt(t.lot),
      entry: txt(t.entry), entryAt: t.openedAt || t.date,
      exit: txt(t.exit), exitAt: t.closedAt || t.date,
      sl: null, target: null,
      pnl: num(t.pnl), pnlNote: num(t.pnl) == null ? 'pnl absent — shown as —, not 0' : null,
      day: dayKey(t.closedAt) || dayKey(t.date), source: '/api/gamma-blast/status', lastUpdated: ist(t.closedAt) || 'this read',
      raw: t, legs: null, reason: t.reason ? txt(t.reason) : null
    });
  });
  return rows;
}

function rowsSignal(d) {
  var rows = [];
  if (!d) return rows;
  (d.open || []).forEach(function (p) {
    rows.push({
      engine: 'Signal Paper', status: 'OPEN',
      inst: txt(p.inst), structure: txt(p.structure || 'SIGNAL PAPER'), cepe: 'SHORT/DIR',
      strike: Array.isArray(p.strikes) ? p.strikes.join(' ') : txt(p.strike || null),
      expiry: null,
      lotQty: txt(p.qty),
      entry: 'net ' + txt(p.entryNet), entryAt: p.openedAt,
      last: p.lastNet != null ? txt(p.lastNet) : '—',
      exit: '—', exitAt: null, sl: null, target: null,
      pnl: num(p.pnl),
      pnlNote: num(p.pnl) == null ? 'the signal engine does not carry an unrealized P&L on open rows — unknown, not 0' : null,
      day: dayKey(p.openedAt), source: '/api/signal-paper/status', lastUpdated: d.generatedAt ? ist(d.generatedAt) : 'this read',
      raw: p, legs: null
    });
  });
  (d.recent || []).forEach(function (c) {
    rows.push({
      engine: 'Signal Paper', status: 'CLOSED',
      inst: txt(c.inst), structure: txt(c.structure || 'SIGNAL PAPER'), cepe: 'SHORT/DIR',
      strike: Array.isArray(c.strikes) ? c.strikes.join(' ') : txt(c.strike || null),
      expiry: null,
      lotQty: txt(c.qty),
      entry: 'net ' + txt(c.entryNet), entryAt: c.openedAt,
      exit: c.exitPnlPts != null ? 'exitPnlPts ' + txt(c.exitPnlPts) : '—', exitAt: c.closedAt,
      sl: null, target: null,
      pnl: num(c.pnl), pnlNote: num(c.pnl) == null ? 'pnl absent — shown as —, not 0' : null,
      day: dayKey(c.closedAt), source: '/api/signal-paper/status', lastUpdated: ist(c.closedAt) || 'this read',
      raw: c, legs: null, reason: c.reason ? txt(c.reason) : null
    });
  });
  return rows;
}

/* /api/positions — a CONSOLIDATED cross-check with the broker-known legs[]
   (item 6).  Its rows are flagged `cross` and are EXCLUDED from the KPI sums
   (the numbers come from the engines themselves), so a consolidated position
   is never double-counted. */
function rowsPositions(d) {
  var rows = [];
  if (!d || !Array.isArray(d.positions)) return rows;
  d.positions.forEach(function (p) {
    var legs = (Array.isArray(p.legs) && p.legs.length)
      ? p.legs.map(function (l, i) {
        return { name: 'leg ' + (i + 1), side: txt(l.side), type: txt(l.type), strike: txt(l.strike), px: txt(l.px),
          contractName: l.contractName || null, expiryDate: l.expiryDate || null };
      })
      : null;
    rows.push({
      engine: txt(p.engine || 'positions'), status: 'OPEN', cross: true,
      inst: txt(p.inst), structure: txt(p.structure || '—'), cepe: 'SHORT/DIR',
      strike: legs ? txt(legs[0].strike) : '—',
      expiry: legs && legs[0] && legs[0].expiryDate ? txt(legs[0].expiryDate) : null,
      lotQty: txt(p.qty) + ' × ' + txt(p.lot),
      entry: txt(p.entryPx), entryAt: p.entryAt,
      last: p.mtm != null ? txt(p.mtm) : '—',
      exit: '—', exitAt: null, sl: null, target: null,
      pnl: num(p.pnl),
      pnlNote: num(p.pnl) == null ? (p.note ? 'P&L not computed by the engine — ' + p.note : 'P&L not computed by the engine yet — shown as —, not 0') : null,
      day: dayKey(p.entryAt), source: '/api/positions', lastUpdated: d.generatedAt ? ist(d.generatedAt) : 'this read',
      raw: p, legs: legs, lotSource: p.lotSource, calcVersion: null, mode: null,
      notional: num(p.notional)
    });
  });
  return rows;
}

/* /api/paper/gate — REJECTED rows (item 4).  The live shape carries
   byEngine{<name>:{attempts,allowed,refused,exits,lastReason,lastRefusedAt}}
   and a top-level refusals[] (per-trade objects when the engine records
   them).  A refusal is a decision, not a trade: its P&L is "—" by
   definition, and a zero-refusal engine is NOT a row (0 refusals is a clean
   day, not an event). */
function rowsGate(d) {
  var rows = [];
  if (!d) return rows;
  (d.refusals || []).forEach(function (r) {
    rows.push({
      engine: txt(r.engine || 'paper-gate'), status: 'REJECTED',
      inst: txt(r.inst || r.symbol || null), structure: 'REFUSED (never entered)', cepe: '—',
      strike: '—', expiry: null, lotQty: '—',
      entry: '—', entryAt: r.at,
      last: '—', exit: '—', exitAt: null, sl: null, target: null,
      pnl: null, pnlNote: 'refused — no position, no P&L',
      day: dayKey(r.at), source: '/api/paper/gate', lastUpdated: ist(r.at) || 'this read',
      raw: r, legs: null,
      reason: Array.isArray(r.reasons) ? r.reasons.join(', ') : (r.reason ? txt(r.reason) : null)
    });
  });
  Object.keys(d.byEngine || {}).forEach(function (name) {
    var e = d.byEngine[name] || {};
    var refused = num(e.refused);
    if (refused == null || refused === 0) return;   /* 0 refusals ≠ a rejected row */
    rows.push({
      engine: name, status: 'REJECTED',
      inst: '—', structure: 'REFUSED × ' + refused + ' today (count from byEngine — no per-trade refusal objects sent)', cepe: '—',
      strike: '—', expiry: null, lotQty: '—',
      entry: '—', entryAt: e.lastRefusedAt,
      last: '—', exit: '—', exitAt: null, sl: null, target: null,
      pnl: null, pnlNote: 'refused — no position, no P&L',
      day: dayKey(e.lastRefusedAt), source: '/api/paper/gate', lastUpdated: ist(e.lastRefusedAt) || 'this read',
      raw: e, legs: null, reason: e.lastReason ? txt(e.lastReason) : null
    });
  });
  return rows;
}

/* assemble every master row from whatever routes answered this round. */
function allRows(res) {
  var D = function (k) { return res && res[k] && res[k].ok ? res[k].data : null; };
  return rowsAgents(D('agents'))
    .concat(rowsAgentsTx(D('agentsTx')))
    .concat(rowsPop(D('pop')))
    .concat(rowsBounce(Object.assign(D('bounce') || {}, {})))
    .concat(rowsStrangle(D('strangle')))
    .concat(rowsGamma(D('gamma')))
    .concat(rowsSignal(D('signal')))
    .concat(rowsPositions(D('positions')))
    .concat(rowsGate(D('gate')));
}

/* the filter row (item 4).  `f` = { engine:'all'|key, statuses:[...],
   q:'text', date:'all'|'today'|'7d'|'range', from:'', to:'', gate:bool }.
   The gate toggle shows only REJECTED rows (the blocked-not-executed set). */
function filterRows(rows, f) {
  f = f || {};
  var now = new Date();
  var today = now.toISOString().slice(0, 10);
  var from7 = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
  var q = String(f.q || '').toUpperCase();
  return rows.filter(function (r) {
    if (f.engine && f.engine !== 'all' && r.engine !== f.engine) return false;
    if (Array.isArray(f.statuses) && f.statuses.length && f.statuses.indexOf(r.status) < 0) return false;
    if (f.gate && r.status !== 'REJECTED') return false;
    if (q && String(r.inst || '').toUpperCase().indexOf(q) < 0 && String(r.structure || '').toUpperCase().indexOf(q) < 0 && String(r.cepe || '').toUpperCase().indexOf(q) < 0) return false;
    var day = r.day;
    if (f.date === 'today' && day !== today) return false;
    if (f.date === '7d' && (day == null || day < from7 || day > today)) return false;
    if (f.date === 'range') {
      if (f.from && day != null && day < f.from) return false;
      if (f.to && day != null && day > f.to) return false;
    }
    return true;
  });
}

/* one master-table row, plus its LEGS sub-row when the source has legs
   (item 6).  Every API-derived string is escaped.  `idx` is the row's
   position in the UNFILTERED list — the drawer (item 7) looks the raw record
   up by it. */
function rowHtml(r, idx) {
  var stCls = { OPEN: 'st-open', CLOSED: 'st-closed', PENDING: 'st-pending', REJECTED: 'st-rejected' }[r.status] || 'st-open';
  var out = '<tr class="trade" data-idx="' + idx + '" tabindex="0">'
    + '<td class="eng">' + esc(r.engine) + (r.cross ? ' <span class="dim cross-badge" title="cross-check overlay — excluded from the KPI sums">check</span>' : '') + '</td>'
    + '<td><span class="stc ' + stCls + '">' + esc(r.status) + '</span></td>'
    + '<td>' + esc(r.inst) + '</td>'
    + '<td>' + esc(r.structure) + '</td>'
    + '<td>' + esc(r.cepe) + '</td>'
    + '<td>' + esc(r.strike) + '</td>'
    + '<td>' + (r.expiry == null ? '<span class="dim">—</span>' : esc(r.expiry)) + '</td>'
    + '<td>' + esc(r.lotQty) + '</td>'
    + '<td>' + esc(r.entry) + (r.entryAt ? '<div class="dim sub">' + esc(r.entryAt) + '</div>' : '') + '</td>';
  if (r.status === 'CLOSED') {
    out += '<td>' + esc(r.exit) + (r.exitAt ? '<div class="dim sub">' + esc(r.exitAt) + '</div>' : '') + '</td>';
  } else {
    out += '<td>' + esc(r.exit) + '<div class="dim sub">last ' + esc(r.last != null ? r.last : '—') + '</div></td>';
  }
  out += '<td>' + (r.sl == null ? '<span class="dim">—</span>' : esc(r.sl)) + '</td>'
    + '<td>' + (r.target == null ? '<span class="dim">—</span>' : esc(r.target)) + '</td>'
    + '<td class="pnl">' + pnlCell(r.pnl, r.pnlNote) + (r.reason ? '<div class="dim sub">' + esc(r.reason) + '</div>' : '') + '</td>'
    + '<td class="dim">' + esc(r.source) + '</td>'
    + '<td class="dim">' + esc(r.lastUpdated || '—') + '</td>'
    + '</tr>';
  if (r.legs && r.legs.length) {
    out += '<tr class="legs"><td colspan="15"><span class="lk">LEGS:</span> '
      + r.legs.map(function (l) {
        var s = esc(l.side || '—') + ' ' + esc(l.type || '') + ' @ ' + esc(l.strike || '—');
        if (l.px != null && l.px !== '—') s += ' · entry ' + esc(l.px);
        if (l.name && /^(ce|pe|ceWing|peWing|shortCE|shortPE|wingCE|wingPE|leg \d+)$/.test(l.name) && l.side) s = esc(l.name) + ' — ' + s;
        if (l.contractName) s += ' <span class="dim">(' + esc(l.contractName) + (l.expiryDate ? ' · exp ' + esc(l.expiryDate) : '') + ')</span>';
        return s;
      }).join(' · ')
      + '</td></tr>';
  }
  return out;
}

/* the KPI strip numbers (item 2): each total is the sum of the parts the
   LIVE engines actually send; a part the route does not carry (or an offline
   route) is NAMED in `missing`, never padded with 0. */
function kpis(res) {
  var D = function (k) { return res && res[k] && res[k].ok ? res[k].data : null; };
  var acc = function () { return { parts: [], missing: [] }; };
  var push = function (a, v, label) { var n = num(v); if (n == null) a.missing.push(label); else a.parts.push(n); };
  var sum = function (a) { return a.parts.length ? a.parts.reduce(function (x, y) { return x + y; }, 0) : null; };

  var today = acc();
  var a = D('agents'), s = D('strangle'), g = D('gamma');
  push(today, a && a.dayPnl, 'AI Agents');
  push(today, s && s.netPnl, 'Strangle');
  push(today, g && g.today && g.today.netPnl, 'Gamma Blast');

  var all = acc();
  push(all, a && a.allTime && a.allTime.netPnl, 'AI Agents');
  push(all, s && s.allTime && s.allTime.netPnl, 'Strangle');
  push(all, g && g.allTime && g.allTime.netPnl, 'Gamma Blast');
  var sg = D('signal');
  push(all, sg && sg.allTime && sg.allTime.netPnl, 'Signal Paper');

  /* current unrealized: the P&L of every open position, computed only where
     the engine's own shape says so.  Unknown legs are COUNTED separately
     (item 2), never folded into the number. */
  var unKnown = 0, unUnknown = 0, unVal = 0, anyUn = false;
  if (a) {
    (a.open || []).forEach(function (t) {
      var ok = ['last', 'entry', 'qty', 'lot'].every(function (k) { return num(t[k]) != null; });
      if (ok) { anyUn = true; unVal += (num(t.last) - num(t.entry)) * num(t.qty) * num(t.lot); unKnown++; } else unUnknown++;
    });
    (a.condors || []).forEach(function (t) {
      var ok = ['credit', 'lastCost', 'qty', 'lot'].every(function (k) { return num(t[k]) != null; });
      if (ok) { anyUn = true; unVal += (num(t.credit) - num(t.lastCost)) * num(t.qty) * num(t.lot); unKnown++; } else unUnknown++;
    });
  }
  var b = D('bounce');
  if (b) {
    if (num(b.openPnl) != null) { anyUn = true; unVal += num(b.openPnl); unKnown += num(b.openPnlKnown) || 0; }
    unUnknown += num(b.openPnlUnknown) || 0;
  }
  if (s) (s.openPositions || []).forEach(function (p) {
    var n = num(p.unrealizedPnl);
    if (n != null) { anyUn = true; unVal += n; unKnown++; } else unUnknown++;
  });
  if (g) (g.openPositions || []).forEach(function (p) {
    var ok = ['last', 'entry', 'qty', 'lot'].every(function (k) { return num(p[k]) != null; });
    if (ok) { anyUn = true; unVal += (num(p.last) - num(p.entry)) * num(p.qty) * num(p.lot); unKnown++; } else unUnknown++;
  });

  return {
    today: sum(today), todayMissing: today.missing,
    allTime: sum(all), allTimeMissing: all.missing,
    /* unknown = null (no open leg anywhere to count) vs a number is the
       difference between "nothing is open" and "open but unread". */
    unrealized: anyUn ? unVal : (unUnknown ? null : null),
    unKnown: unKnown, unUnknown: unUnknown,
    unUnknownOnly: anyUn === false && unUnknown > 0
  };
}

/* the per-engine status chip (item 8).  `seen` maps route key → last good
   read time (kept by the poller across rounds): a route that was good and
   now fails reads STALE (last good X), one that never read reads OFFLINE,
   a live read whose own `generatedAt` lags by more than 2× the poll
   interval also reads STALE. */
function chip(res, seen, now) {
  var r = res;
  if (r && r.ok) {
    if (r.generatedAt) {
      var g = /^\d{13}$/.test(String(r.generatedAt)) ? Number(r.generatedAt) : Date.parse(r.generatedAt);
      if (!isNaN(g) && (now - g) > 2 * 30000) return '<span class="st stale">STALE</span>';
    }
    return '<span class="st live">LIVE</span>';
  }
  if (seen && seen.lastGood) {
    return '<span class="st stale">STALE (last good ' + ist(new Date(seen.lastGood).toISOString()) + ')</span>';
  }
  return '<span class="st off">OFFLINE</span>';
}
/* AT::SLICE-END */

/* ═══ below the slice line: DOM wiring — polling, filters, drawer ═══════════ */
(function mount() {
  var $ = function (id) { return document.getElementById(id); };
  var RES = {};                 /* last full round from loadAll() */
  var SEEN = {};               /* route key → { lastGood } across rounds */
  var F = { engine: 'all', statuses: [], q: '', date: 'all', from: '', to: '', gate: false };

  /* the engine filter options come from the fixed route list (the labels are
     ours, not the backend's — no escaping risk there). */
  $('atEngine').innerHTML = '<option value="all">All</option>'
    + ROUTES.filter(function (r) { return r.k === 'agents' || r.k === 'agentsTx' || ['pop', 'bounce', 'strangle', 'gamma', 'signal'].indexOf(r.k) >= 0; })
      .map(function (r) { return '<option value="' + r.k + '">' + esc(r.label) + '</option>'; }).join('');

  /* status chips (item 4): multi-select — clicking toggles membership; an
     empty selection shows every status. */
  ['OPEN', 'CLOSED', 'PENDING', 'REJECTED'].forEach(function (s) {
    var el = $('stc-' + s);
    el.addEventListener('click', function () {
      var i = F.statuses.indexOf(s);
      if (i >= 0) F.statuses.splice(i, 1); else F.statuses.push(s);
      el.classList.toggle('on', i < 0);
      el.setAttribute('aria-pressed', String(i < 0));
      paintRows();
    });
  });
  /* date chips (item 4). */
  ['today', '7d', 'all'].forEach(function (d) {
    var el = $('dct-' + d);
    el.addEventListener('click', function () {
      F.date = d;
      ['today', '7d', 'all'].forEach(function (x) { $('dct-' + x).classList.toggle('on', x === d); });
      paintRows();
    });
  });
  $('atFrom').addEventListener('change', function () { F.from = this.value; F.date = 'range'; paintRows(); });
  $('atTo').addEventListener('change', function () { F.to = this.value; F.date = 'range'; paintRows(); });
  $('atGate').addEventListener('click', function () {
    F.gate = !F.gate;
    this.classList.toggle('on', F.gate);
    this.setAttribute('aria-pressed', String(F.gate));
    paintRows();
  });
  $('atEngine').addEventListener('change', function () { F.engine = this.value; paintRows(); });
  $('atQ').addEventListener('input', function () { F.q = this.value.trim(); paintRows(); });

  var ROWS = [];                /* the unfiltered list of the last round */

  function paintRows() {
    var shown = filterRows(ROWS, F);
    var tb = $('atRows');
    if (!shown.length) {
      tb.innerHTML = '<tr><td colspan="15" class="dim empty-note">no rows match the current filters — a filter result, not an empty book (clear a filter to check)</td></tr>';
      return;
    }
    tb.innerHTML = shown.map(function (r) { return rowHtml(r, ROWS.indexOf(r)); }).join('');
  }

  /* evidence drawer (item 7): the raw record as sent, field by field. */
  function openDrawer(idx) {
    var r = ROWS[idx];
    if (!r) return;
    $('atDrawerTitle').textContent = r.engine + ' · ' + (r.inst || 'gate') + ' · ' + r.status;
    var raw = r.raw || {};
    var keys = Object.keys(raw);
    $('atDrawerSub').textContent = r.source + ' — as sent by the backend, no re-interpretation';
    $('atDrawerBody').innerHTML = keys.length
      ? '<table class="raw"><tbody>' + keys.map(function (k) {
        var v = raw[k];
        var cell;
        if (v === null) cell = '<span class="dim">null (not sent)</span>';
        else if (v === undefined) cell = '<span class="dim">absent</span>';
        else if (typeof v === 'object') cell = '<pre class="pre">' + esc(JSON.stringify(v, null, 1)) + '</pre>';
        else cell = esc(String(v));
        return '<tr><td class="rk">' + esc(k) + '</td><td>' + cell + '</td></tr>';
      }).join('') + '</tbody></table>'
      : '<div class="dim">this row carries no raw record</div>';
    /* the named honesty footnotes (items 3 / 5 / 10). */
    $('atDrawerBody').insertAdjacentHTML('beforeend',
      '<div class="dim fnote" style="margin-top:10px;line-height:1.5">'
      + 'SL / Target read "—" because no engine route currently sends a per-trade stop or target price — those rules live in each engine’s config, not in its trade payload; this page never re-derives them.'
      + '  ·  No route carries a Pending status string today (an open leg whose P&L is unknown is counted in Bounce’s openPnlUnknown and shown separately, not as 0); Rejected rows come only from /api/paper/gate (byEngine refused counts + refusals[]), and a refusal is a recorded decision, not an executed trade.'
      + '</div>');
    $('atDrawer').classList.add('on');
    $('atDrawer').setAttribute('aria-hidden', 'false');
    $('atScrim').classList.add('on');
  }
  function closeDrawer() {
    $('atDrawer').classList.remove('on');
    $('atDrawer').setAttribute('aria-hidden', 'true');
    $('atScrim').classList.remove('on');
  }
  $('atRows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr.trade');
    if (tr && tr.getAttribute('data-idx') != null) openDrawer(Number(tr.getAttribute('data-idx')));
  });
  $('atRows').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    var tr = e.target.closest('tr.trade');
    if (tr && tr.getAttribute('data-idx') != null) openDrawer(Number(tr.getAttribute('data-idx')));
  });
  $('atDrawerClose').addEventListener('click', closeDrawer);
  $('atScrim').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });

  function paintKpis() {
    var K = kpis(RES);
    var miss = function (arr, label) {
      if (!arr || !arr.length) return '';
      return '<div class="s dim">' + label + ' not included: ' + arr.join(', ') + ' (offline / no figure)</div>';
    };
    var unLine = K.unUnknown
      ? '<span class="neg" title="legs whose P&L the engine does not yet know — shown separately, never folded into the number">' + K.unUnknown + ' unknown leg(s) shown separately</span>'
      : 'no unknown legs';
    $('atKpis').innerHTML =
      '<div class="at-kpi"><div class="l">Today’s Paper Net P&L</div><div class="v ' + (K.today == null ? 'fl' : K.today > 0 ? 'pos' : K.today < 0 ? 'neg' : 'fl') + '">' + (K.today == null ? '—' : pnlCell(K.today)) + '</div>' + miss(K.todayMissing, 'part(s)') + '</div>'
      + '<div class="at-kpi"><div class="l">Total Paper Net P&L</div><div class="v ' + (K.allTime == null ? 'fl' : K.allTime > 0 ? 'pos' : K.allTime < 0 ? 'neg' : 'fl') + '">' + (K.allTime == null ? '—' : pnlCell(K.allTime)) + '</div>' + miss(K.allTimeMissing, 'part(s)') + '</div>'
      + '<div class="at-kpi"><div class="l">Current Unrealized P&L</div><div class="v ' + (K.unrealized == null ? 'fl' : K.unrealized > 0 ? 'pos' : K.unrealized < 0 ? 'neg' : 'fl') + '">' + (K.unrealized == null ? '—' : pnlCell(K.unrealized)) + '</div>'
      + '<div class="s">known ' + K.unKnown + ' leg(s) · ' + unLine + '</div></div>';
  }

  /* the per-engine KPI cards, each topped by its LIVE / STALE / OFFLINE
     chip (item 8) and carrying the engine's own win rate + n<30 tag. */
  function paintCards() {
    var now = Date.now();
    var D = function (k) { return RES[k] && RES[k].ok ? RES[k].data : null; };
    var c = function (key, title, body) {
      return '<div class="at-card">' + chip(RES[key], SEEN[key], now) + '<span class="ct">' + esc(title) + '</span>' + '<div class="cb">' + body + '</div></div>';
    };
    var a = D('agents'), s = D('strangle'), g = D('gamma'), sg = D('signal'), b = D('bounce'), p = D('pop');
    var cards = [];
    cards.push(c('agents', 'AI Agents · /api/agents',
      (a
        ? '<div>today ' + pnlCell(a.dayPnl) + ' · ' + ((a.closedToday || []).length) + ' closed today</div>'
          + '<div>all-time ' + pnlCell(a.allTime && a.allTime.netPnl) + ' · win ' + winRate(a.allTime && a.allTime.wins, a.allTime && a.allTime.trades, a.allTime && a.allTime.winRate) + '</div>'
          + '<div>open ' + ((a.open || []).length + (a.condors || []).length) + ' · lot source ' + esc(a.lotSource || '—') + '</div>'
        : '<div class="dim">route not readable: ' + esc(RES.agents ? RES.agents.error : 'no read yet') + '</div>')));
    cards.push(c('pop', 'PoP Seller · /api/pop/status',
      (p
        ? '<div>open ' + ((p.openPositions != null ? p.openPositions : (p.book || []).filter(function (x) { return x.status !== 'CLOSED'; }).length)) + ' · closed ' + (p.closedTotal != null ? p.closedTotal : '—') + '</div>'
          + '<div>credit collected ' + pnlCell(p.totalCredit) + '</div>'
        : '<div class="dim">route not readable: ' + esc(RES.pop ? RES.pop.error : 'no read yet') + '</div>')));
    cards.push(c('bounce', 'Bounce · /api/bounce/status',
      (b
        ? '<div>open ' + ((b.openPositions || []).length) + ' · openPnl ' + pnlCell(b.openPnl) + '</div>'
          + '<div>today ' + (b.closedToday != null ? b.closedToday : '—') + ' closed · win ' + winRate(b.wins, b.closedToday, b.winRate) + '</div>'
          + '<div class="dim">known ' + (b.openPnlKnown != null ? b.openPnlKnown : '—') + ' · unknown ' + (b.openPnlUnknown != null ? b.openPnlUnknown : '—') + '</div>'
        : '<div class="dim">route not readable: ' + esc(RES.bounce ? RES.bounce.error : 'no read yet') + '</div>')));
    cards.push(c('strangle', 'Strangle · /api/strangle/status',
      (s
        ? '<div>today ' + pnlCell(s.netPnl) + ' · ' + (s.closedToday != null ? s.closedToday : '—') + ' closed today · win ' + winRate(s.wins, s.closedToday, s.winRate) + '</div>'
          + '<div>all-time ' + pnlCell(s.allTime && s.allTime.netPnl) + ' · win ' + winRate(s.allTime && s.allTime.wins, s.allTime && s.allTime.trades, s.allTime && s.allTime.winRate) + '</div>'
          + '<div class="dim">open ' + ((s.openPositions || []).length) + '</div>'
        : '<div class="dim">route not readable: ' + esc(RES.strangle ? RES.strangle.error : 'no read yet') + '</div>')));
    cards.push(c('gamma', 'Gamma Blast · /api/gamma-blast/status',
      (g
        ? '<div>today ' + pnlCell(g.today && g.today.netPnl) + ' · ' + (g.today && g.today.trades != null ? g.today.trades : '—') + ' trades · win ' + winRate(g.today && g.today.wins, g.today && g.today.trades, g.today && g.today.winRate) + '</div>'
          + '<div>all-time ' + pnlCell(g.allTime && g.allTime.netPnl) + ' · win ' + winRate(g.allTime && g.allTime.wins, g.allTime && g.allTime.trades, g.allTime && g.allTime.winRate) + '</div>'
          + '<div class="dim">open ' + ((g.openPositions || []).length) + ' · lot source ' + esc(g.lotSource || '—') + '</div>'
        : '<div class="dim">route not readable: ' + esc(RES.gamma ? RES.gamma.error : 'no read yet') + '</div>')));
    cards.push(c('signal', 'Signal Paper · /api/signal-paper/status',
      (sg
        ? '<div>all-time ' + pnlCell(sg.allTime && sg.allTime.netPnl) + ' · win ' + winRate(sg.allTime && sg.allTime.wins, sg.allTime && sg.allTime.trades, sg.allTime && sg.allTime.winRate) + '</div>'
          + '<div class="dim">open ' + ((sg.open || []).length) + (sg.generatedAt ? ' · generated ' + ist(sg.generatedAt) : '') + '</div>'
        : '<div class="dim">route not readable: ' + esc(RES.signal ? RES.signal.error : 'no read yet') + '</div>')));
    cards.push(c('gate', 'Paper Gate · /api/paper/gate',
      (D('gate')
        ? '<div>day ' + esc(D('gate').day || '—') + ' · enforced: ' + (D('gate').enforced ? 'yes' : 'no') + '</div>'
          + '<div class="dim">refusals ' + ((D('gate').refusals || []).length) + ' · openGated ' + ((D('gate').openGated || []).length) + '</div>'
        : '<div class="dim">route not readable: ' + esc(RES.gate ? RES.gate.error : 'no read yet') + '</div>')));
    cards.push(c('positions', 'Positions · /api/positions',
      (D('positions')
        ? '<div class="dim">cross-check of open positions: ' + ((D('positions').positions || []).length) + ' row(s) — not a KPI source (excluded from the sums)</div>'
        : '<div class="dim">route not readable: ' + esc(RES.positions ? RES.positions.error : 'no read yet') + '</div>')));
    $('atCards').innerHTML = cards.join('');
  }

  async function round() {
    RES = await loadAll();
    Object.keys(RES).forEach(function (k) {
      var r = RES[k];
      if (r.ok) SEEN[k] = { lastGood: r.lastGood };
      else if (!SEEN[k]) SEEN[k] = null;   /* kept so the chip can say OFFLINE honestly */
    });
    ROWS = allRows(RES);
    paintKpis();
    paintCards();
    paintRows();
    var last = $('atLast');
    if (last) last.textContent = ist(new Date().toISOString());
  }

  round();
  setInterval(round, 30000);   /* the 30 s auto-refresh (item 8) */
})();
