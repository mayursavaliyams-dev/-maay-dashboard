'use strict';
/**
 * stock-moments — when a stock is having its moment, say so line by line:
 * what moved, by how much, against which rule, from which source, at what time,
 * and which filing or headline explains it — or that nothing does.
 *
 * A MOMENT is not a prediction. It is a statement that three measured things
 * happened together, each named with its source:
 *
 *   price     the stock moved ≥ pricePct today            (fo-stockdata quote, Yahoo)
 *   volume    at ≥ volumeRatio × its 10-day average       (fo-stockdata quote)
 *   options   its own options confirm: OI or option volume up ≥ optPct since the
 *             previous sweep, or ATM IV up ≥ ivPts        (stock-options record)
 *
 * plus a CATALYST line when a filing, regulator item, deal or headline for the
 * symbol exists inside the window — with its tier — or an explicit
 * "UNEXPLAINED: no catalyst in filings, regulator feeds, deals or media" line.
 *
 * Every threshold is a judgement, disclosed on the record. No false-positive
 * rate has been measured for any of them; that is what the ledger this writes
 * is for.
 */

const DEFAULTS = Object.freeze({
  pricePct: 3,          // % move today, either direction
  volumeRatio: 1.5,     // × 10-day average volume
  optPct: 10,           // % rise in total OI or options volume since previous sweep
  ivPts: 3,             // ATM IV points up since previous sweep
  catalystWindowH: 24,
});

const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);

/**
 * @param {object} args
 * @param {object} args.record     stock-options record for the symbol (may be null)
 * @param {object} args.quote      fo-stockdata quote shape { price, changePct, volumeRatio, marketState, at } (may be null)
 * @param {Array}  args.catalysts  scan candidates whose `symbols` include this symbol
 * @param {object} [args.opts]     threshold overrides
 * @param {number} [args.now]
 */
/**
 * @param {object} [args.exDate]  catalyst-calendar.mechanical() for this symbol and day:
 *   { status: 'NOT_EX_DATE'|'UNKNOWN_SIZE'|'ADJUSTED', mechanicalPct, adjustedPct, why, action }
 *   MEASURED 2026-09-16: two of the 187 sessions that moved >= 5% were ex-dividend
 *   dates, and in both the dividend was ~45% of the move (MPHASIS -5.59% -> -2.98%,
 *   UNIONBANK -6.46% -> -3.59%). This detector fires at 3%, so without this it calls
 *   a dividend an event. ADJUSTED replaces the move; UNKNOWN_SIZE makes the price
 *   line UNEVALUABLE rather than letting a mechanical drop through as a hit.
 */
function assess({ symbol, record, quote, catalysts = [], opts = {}, now = Date.now(), exDate = null }) {
  const T = { ...DEFAULTS, ...opts };
  const lines = [];
  const L = (kind, status, what, measured, rule, src, at) => lines.push({ kind, status, what, measured, rule, src, at: at || null });
  const ts = (ms) => (ms ? new Date(ms).toISOString() : null);

  /* price — net of anything mechanical */
  const rawPct = quote ? num(quote.changePct) : null;
  const ex = exDate && exDate.status ? exDate : null;
  if (ex && ex.status !== 'NOT_EX_DATE') {
    L('mechanical', ex.status === 'ADJUSTED' ? 'ADJUSTED' : 'UNEVALUABLE',
      "part of today's move that is a corporate action, not an event",
      ex.status === 'ADJUSTED' ? `${ex.mechanicalPct}% of the move is ${ex.action && ex.action.subject}` : (ex.action && ex.action.subject) || 'corporate action of unreadable size',
      'ex-date moves are subtracted before anything is called an event',
      `catalyst-calendar (NSE corporate actions) — ${ex.why}`, null);
  }
  const pct = ex && ex.status === 'ADJUSTED' ? ex.adjustedPct : rawPct;
  const priceSrc = ex && ex.status === 'ADJUSTED'
    ? `fo-stockdata (Yahoo quote), net of ${ex.mechanicalPct}% ${ex.action && ex.action.kind}`
    : 'fo-stockdata (Yahoo quote) regularMarketChangePercent';
  if (ex && ex.status === 'UNKNOWN_SIZE') {
    /* FAIL CLOSED. There IS a corporate action today and we cannot size it, so
       the move cannot be split into event and mechanics. Calling it a hit would
       attribute a dividend to news. */
    L('price', 'UNEVALUABLE', 'move today', rawPct === null ? null : `${r2(rawPct)}% raw`, `|change| ≥ ${T.pricePct}%`,
      `catalyst-calendar — ${ex.why}`, quote && quote.at);
  } else if (pct === null) L('price', 'UNEVALUABLE', 'move today', null, `|change| ≥ ${T.pricePct}%`, 'fo-stockdata (Yahoo quote) — no % change available', quote && quote.at);
  else L('price', Math.abs(pct) >= T.pricePct ? 'HIT' : 'NO', 'move today', `${r2(pct)}%${quote.marketState ? ' (' + quote.marketState + ')' : ''}`, `|change| ≥ ${T.pricePct}%`, priceSrc, quote.at);

  /* volume */
  const vr = quote ? num(quote.volumeRatio) : null;
  if (vr === null) L('volume', 'UNEVALUABLE', 'volume vs 10-day average', null, `≥ ${T.volumeRatio}×`, 'fo-stockdata — no volume ratio (volume or average missing)', quote && quote.at);
  else L('volume', vr >= T.volumeRatio ? 'HIT' : 'NO', 'volume vs 10-day average', `${vr}×`, `≥ ${T.volumeRatio}×`, 'fo-stockdata regularMarketVolume / averageDailyVolume10Day', quote.at);

  /* options */
  const ind = record && record.ok ? record.ind : null, d = record && record.delta;
  if (!ind) L('options', 'UNEVALUABLE', "the stock's own options", null, '—', record ? `stock-options: ${record.reason || 'no record'}` : 'stock-options: no record for this symbol yet');
  else if (!d) L('options', 'UNEVALUABLE', 'options change since previous sweep', `OI ce ${ind.ceOi.v ?? 'null'} / pe ${ind.peOi.v ?? 'null'}`, `ΔOI or Δvolume ≥ ${T.optPct}% · ΔIV ≥ ${T.ivPts} pts`, 'stock-options — first record of the day, no previous sweep to compare', record.at);
  else {
    const oiPct = Math.max(d.ceOiPct ?? -Infinity, d.peOiPct ?? -Infinity);
    const volUp = (d.ceVol ?? 0) + (d.peVol ?? 0);
    const prevVol = (ind.ceVol.v ?? 0) + (ind.peVol.v ?? 0) - volUp;
    const volPct = prevVol > 0 ? r2((volUp / prevVol) * 100) : null;
    const hit = (Number.isFinite(oiPct) && oiPct >= T.optPct) || (volPct !== null && volPct >= T.optPct) || (d.atmIv !== null && d.atmIv >= T.ivPts);
    L('options', hit ? 'HIT' : 'NO', 'options change since previous sweep',
      `ΔOI ce ${d.ceOiPct ?? 'null'}% / pe ${d.peOiPct ?? 'null'}% · Δopt-volume ${volPct ?? 'null'}% · ΔATM IV ${d.atmIv ?? 'null'} pts · PCR(OI) ${ind.pcrOi.v ?? 'null'}`,
      `ΔOI or Δvolume ≥ ${T.optPct}% · ΔIV ≥ ${T.ivPts} pts`, `stock-options (Upstox chain, ${ind.expiry.v || '?'}) — ${d.src}`, record.at);
  }

  /* catalyst */
  const cut = now - T.catalystWindowH * 3600e3;
  const cats = (catalysts || []).filter((c) => c && Date.parse(c.at || 0) >= cut);
  if (!cats.length) L('catalyst', 'NONE', 'why', 'UNEXPLAINED — no catalyst in filings, regulator feeds, deals or media in the window', `within ${T.catalystWindowH}h`, 'fo-monitor scan (NSE filings, SEBI, RBI, NSE deals, openFDA, media)');
  else for (const c of cats.slice(0, 5)) L('catalyst', 'FOUND', c.eventType || 'event', c.title || c.id, `tier ${c.tier || 'B'}${c.tier === 'A1' ? ' — exchange/regulator document' : ' — media report, not a filing'}`, `${c.source || 'unknown source'}${c.url ? ' ' + c.url : ''}`, c.at);

  const hits = (k) => lines.find((l) => l.kind === k && l.status === 'HIT');
  const uneval = (k) => lines.find((l) => l.kind === k && l.status === 'UNEVALUABLE');
  let verdict, why;
  if (hits('price') && hits('volume') && hits('options')) { verdict = 'MOMENT'; why = 'price, volume and the stock\'s own options all moved together'; }
  else if (hits('price') && hits('volume')) { verdict = uneval('options') ? 'WATCH_UNCONFIRMED' : 'WATCH'; why = uneval('options') ? 'price and volume moved; options could not be evaluated' : 'price and volume moved; options did not confirm'; }
  else if (uneval('price') || uneval('volume')) { verdict = 'UNEVALUABLE'; why = 'price or volume could not be measured'; }
  else { verdict = 'NONE'; why = 'no move'; }

  return { symbol, at: ts(now), verdict, why, explained: cats.length > 0,
           catalystTier: cats.length ? (cats.some((c) => c.tier === 'A1') ? 'A1' : 'B') : null,
           lines, thresholds: T,
           note: 'thresholds are judgements, disclosed; no false-positive rate has been measured for them yet — that is what the moments ledger is for' };
}

/** All symbols with records or quotes → sorted moments, MOMENT first. */
function assessAll({ records, quotes, candidates, opts, now = Date.now(), exDates = null }) {
  const bySym = new Map();
  for (const c of candidates || []) for (const s of (c.symbols || [])) { if (!bySym.has(s)) bySym.set(s, []); bySym.get(s).push(c); }
  const syms = new Set([...(records ? records.keys() : []), ...(quotes ? quotes.keys() : [])]);
  const out = [];
  for (const s of syms) out.push(assess({ symbol: s, record: records && records.get(s) || null, quote: quotes && quotes.get(s) || null,
    catalysts: bySym.get(s) || [], opts, now, exDate: exDates && exDates.get ? exDates.get(s) || null : null }));
  const rank = { MOMENT: 0, WATCH: 1, WATCH_UNCONFIRMED: 2, UNEVALUABLE: 3, NONE: 4 };
  return out.sort((a, b) => rank[a.verdict] - rank[b.verdict] || a.symbol.localeCompare(b.symbol));
}

module.exports = { DEFAULTS, assess, assessAll };
