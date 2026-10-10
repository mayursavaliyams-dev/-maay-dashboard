/* ═══════════════════════════════════════════════════════════════════════════
   buzz-logic — the Early Buzz Lane's drawing rules for the News Diagram page
   (docs/221-EARLY-BUZZ-LANE.md), kept apart from the DOM so test/buzz.test.js
   can check them in node.   <script src="/js/buzz-logic.js"></script> → window.BuzzLogic

   BINDING: buzz is UNVERIFIED until CONFIRMED. Nothing here may give a BUZZ or
   CORROBORATING item a score, a sign or a side other than WAIT, and nothing here
   writes into a news-diagram row.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BuzzLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var OPEN = { BUZZ: 1, CORROBORATING: 1 };

  /* one state → how it is drawn */
  function stateStyle(state) {
    switch (state) {
      case 'BUZZ': return { cls: 'bz-buzz', label: 'UNVERIFIED', color: 'var(--dim)', dash: '2 3', strike: false, flows: false, sideBox: true, ring: true };
      case 'CORROBORATING': return { cls: 'bz-corr', label: 'UNVERIFIED', color: 'var(--muted)', dash: '2 3', strike: false, flows: true, sideBox: false, ring: true };
      case 'CONFIRMED': return { cls: 'bz-conf', label: 'CONFIRMED', color: 'var(--green)', dash: null, strike: false, flows: true, sideBox: false, ring: false };
      case 'DENIED': return { cls: 'bz-den', label: 'DENIED', color: 'var(--red)', dash: null, strike: true, flows: false, sideBox: false, ring: false };
      case 'EXPIRED': return { cls: 'bz-exp', label: 'EXPIRED', color: 'var(--faint)', dash: null, strike: false, flows: false, sideBox: false, ring: false };
      default: return { cls: '', label: String(state || ''), color: 'var(--dim)', dash: null, strike: false, flows: false, sideBox: false, ring: false };
    }
  }

  /**
   * a radar row: what the page shows for one buzz item next to the stock's diagram row (if any).
   * Unverified → score null, side WAIT, expected ± only. CONFIRMED → the diagram's own score (the fixed rule),
   * with "+1 early" shown when a raw NSE filing confirmed it before any newspaper. DENIED → struck through,
   * "−1" shown only when a scored diagram row exists. The diagram row is never changed.
   */
  function rowView(item, diagramRow) {
    var st = stateStyle(item.state), open = !!OPEN[item.state];
    var base = diagramRow && isFinite(diagramRow.score) ? diagramRow.score : null;
    var v = { state: item.state, label: st.label, cls: st.cls, strike: st.strike, side: 'WAIT', sign: open ? null : (diagramRow ? diagramRow.sign : null), expected: item.expected || '±', score: null, adj: null, adjText: '' };
    if (open) return v;
    if (item.state === 'CONFIRMED') { v.score = base; v.side = diagramRow ? diagramRow.side : 'WAIT'; if (item.early) { v.adj = 1; v.adjText = '+1 early'; } }
    else if (item.state === 'DENIED' && base !== null) { v.adj = -1; v.adjText = '−1'; v.score = base; v.side = diagramRow.side; }
    return v;
  }

  /* D1: only CORROBORATING (and CONFIRMED) items flow to a stock node that is drawn; BUZZ goes to the side box */
  function d1Buzz(items, drawnSymbols) {
    var drawn = {}; (drawnSymbols || []).forEach(function (s) { drawn[s] = 1; });
    var links = [], side = [], off = [];
    (items || []).forEach(function (it) {
      var st = stateStyle(it.state);
      if (st.sideBox) side.push(it);
      else if (st.flows) { if (drawn[it.symbol]) links.push({ from: 'Buzz (unverified)', to: it.symbol, state: it.state, dash: '2 3', strength: it.strength }); else off.push(it); }
    });
    return { links: links, sideBox: side, notDrawn: off };
  }

  /* D2: the top "Buzz" lane — one dashed dot per item at its first buzz; a confirmation adds a line + "+NN min lead" */
  function d2Lane(items, from, to) {
    var dots = [], leads = [];
    (items || []).forEach(function (it) {
      if (!(it.firstBuzzAt >= from && it.firstBuzzAt <= to)) return;
      dots.push({ at: it.firstBuzzAt, symbol: it.symbol, state: it.state, dash: '2 2', id: it.id });
      if (it.state === 'CONFIRMED' && it.confirm && isFinite(it.confirm.at) && isFinite(it.leadMin)) leads.push({ from: it.firstBuzzAt, to: Math.min(to, it.confirm.at), symbol: it.symbol, text: (it.leadMin >= 0 ? '+' : '') + it.leadMin + ' min lead' });
    });
    return { dots: dots, leads: leads };
  }

  /* D3: stocks with an OPEN buzz get a grey dashed ring */
  function ringSet(items) { var s = {}; (items || []).forEach(function (it) { if (OPEN[it.state]) s[it.symbol] = 1; }); return s; }

  /* header chip */
  function chip(c) { c = c || {}; return 'Open buzz: ' + (c.open || 0) + ' · Confirmed today: ' + (c.confirmedToday || 0) + ' · Denied today: ' + (c.deniedToday || 0); }

  /* radar filters: state, minimum strength, stock text, source platform */
  function filter(items, f) {
    f = f || {}; var q = String(f.q || '').trim().toUpperCase();
    return (items || []).filter(function (it) {
      return (!f.state || f.state === 'ALL' || it.state === f.state) && (!(f.minStrength > 1) || (it.strength || 0) >= f.minStrength)
        && (!q || it.symbol.indexOf(q) >= 0) && (!f.source || f.source === 'ALL' || (it.sources || []).some(function (s) { return s.indexOf(f.source + ':') === 0 || (f.source === 'web' && s.indexOf('web:') === 0); }));
    });
  }

  function fmtPct(v) { return v === null || v === undefined || !isFinite(v) ? '—' : (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%'; }

  return { stateStyle: stateStyle, rowView: rowView, d1Buzz: d1Buzz, d2Lane: d2Lane, ringSet: ringSet, chip: chip, filter: filter, fmtPct: fmtPct, OPEN: OPEN };
});
