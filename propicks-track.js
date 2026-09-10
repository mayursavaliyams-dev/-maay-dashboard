'use strict';
/**
 * propicks-track — measure a pick list, and refuse to measure it when the anchor
 * cannot be corroborated.
 *
 * WHY THIS EXISTS, AND WHAT IT FOUND
 *
 * `data/investing-propicks.json` holds 13 Indian stocks captured from an
 * InvestingPro screenshot. Every row carries a `priceWhenAdded` and a
 * `pickedAt`, and **not one row carries a current price** — so the file has
 * never been able to say whether a single pick worked.
 *
 * Filling the current price is easy: Yahoo resolves all 13. Doing that alone
 * would have produced a tidy table of returns, from +200.4% to -72.8%.
 *
 * All of it would have been wrong. Checked against the actual close on the
 * stated pick date, **all 13 anchors disagree** — by -75% to +156%:
 *
 *     KOLTEPATIL   claimed 198.95   actual close 2025-08-01  412.50
 *     SKIPPER      claimed 201.28   actual close 2025-08-01  516.25
 *     IIFLCAPS     claimed 1247     actual close 2025-08-01  312.20
 *
 * The symbols are right — all 13 resolve to real, plausible companies. And all
 * 13 carry the *identical* `pickedAt`, which a genuine pick history never would.
 * So the anchor is unreliable, and a return computed from an unreliable anchor is
 * a fabricated number wearing the shape of a measurement.
 *
 * Hence the rule this file is built around:
 *
 *     A RETURN IS ONLY COMPUTED WHEN THE ANCHOR HAS BEEN CORROBORATED
 *     AGAINST THE REAL CLOSE ON THE PICK DATE.
 *
 * Otherwise the row is `UNVERIFIED_ANCHOR` and carries no return at all — not a
 * return with a caveat, and not a zero.
 *
 * NO CREDENTIALS, DELIBERATELY
 *
 * Investing.com publishes no retail API, and automating a login to scrape it is
 * against their terms, fragile against 2FA and CAPTCHA, and puts a password that
 * opens the whole account on disk to obtain a list of ticker symbols. `parseExport()`
 * below ingests whatever the user can legitimately copy or export instead. The
 * prices it cannot supply are the ones Yahoo already gives for free.
 */

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/* How far a claimed anchor may sit from the real close before it is disbelieved.
   3% allows for an intraday capture, a different exchange, or a rounding — and
   rejects the 11%-to-156% gaps actually measured. It is a judgement, disclosed
   rather than buried, and no test has produced a false-positive rate for it. */
const ANCHOR_TOLERANCE_PCT = 3;

/**
 * Was the pick really added at that price on that date?
 *
 * Three outcomes. `UNVERIFIABLE` is not `MISMATCH`: one says the claim is wrong,
 * the other says it could not be checked, and treating a missing history as a
 * failed check would condemn every newly added pick.
 */
async function verifyAnchor(symbol, pickedAt, priceWhenAdded, deps = {}) {
  const claimed = num(priceWhenAdded);
  const tol = num(deps.tolerancePct) ?? ANCHOR_TOLERANCE_PCT;

  if (claimed === null) {
    return { status: 'UNVERIFIABLE', claimed: null, actual: null, gapPct: null,
             reason: 'no priceWhenAdded, so there is nothing to corroborate' };
  }
  if (!pickedAt || Number.isNaN(Date.parse(pickedAt))) {
    return { status: 'UNVERIFIABLE', claimed, actual: null, gapPct: null,
             reason: 'no usable pick date, so there is no close to compare against' };
  }

  let close = null;
  try {
    close = await closeOn(symbol, pickedAt, deps);
  } catch (e) {
    return { status: 'UNVERIFIABLE', claimed, actual: null, gapPct: null,
             reason: `history unavailable: ${e.message}` };
  }
  if (close === null) {
    return { status: 'UNVERIFIABLE', claimed, actual: null, gapPct: null,
             reason: `no close for ${symbol} near ${pickedAt} — the stock may not have traded, or the `
                   + 'history does not reach back that far. NOT the same as a wrong price.' };
  }

  const gapPct = Math.round(((claimed - close) / close) * 1000) / 10;
  if (Math.abs(gapPct) <= tol) {
    return { status: 'MATCH', claimed, actual: close, gapPct,
             reason: `the claimed entry is within ${tol}% of the real close on ${pickedAt}` };
  }
  return { status: 'MISMATCH', claimed, actual: close, gapPct,
           reason: `the claimed entry of ${claimed} is ${gapPct}% away from the real close of ${close} `
                 + `on ${pickedAt}. A return measured from this anchor would be fabricated.` };
}

/** The close on, or the first session after, a date. Returns null, never a guess. */
async function closeOn(symbol, dateISO, deps = {}) {
  const chart = deps.chart || (async (sym, opts) => {
    const YahooFinance = require('yahoo-finance2').default;
    const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
    return yf.chart(sym, opts);
  });
  const t = Date.parse(dateISO);
  const from = new Date(t - 5 * 86400000).toISOString().slice(0, 10);
  const to = new Date(t + 6 * 86400000).toISOString().slice(0, 10);
  const c = await chart(`${symbol}.NS`, { period1: from, period2: to, interval: '1d' });
  const rows = (c && c.quotes) || [];
  const want = dateISO.slice(0, 10);
  const exact = rows.find((r) => new Date(r.date).toISOString().slice(0, 10) === want);
  if (exact && num(exact.close) !== null) return num(exact.close);
  /* The next session, for a pick dated on a holiday or a weekend. */
  const after = rows.filter((r) => new Date(r.date).toISOString().slice(0, 10) >= want && num(r.close) !== null);
  return after.length ? num(after[0].close) : null;
}

/**
 * Track a whole pick list.
 *
 * `quotes` is injected (fo-stockdata.quotes by default) so the whole thing is
 * testable without a network, including the branches that matter — the ones
 * where data is missing.
 */
async function track(stocks, deps = {}) {
  const quotesFn = deps.quotes || require('./fo-stockdata').quotes;
  const symbols = Object.keys(stocks || {});
  const { quotes, missing, error } = await quotesFn(symbols, deps);

  const rows = [];
  for (const sym of symbols) {
    const entry = stocks[sym] || {};
    const pick = (entry.propicks || [])[0] || {};
    const q = quotes.get(sym) || null;
    const anchor = await verifyAnchor(sym, pick.pickedAt, pick.priceWhenAdded, deps);

    const row = {
      symbol: sym,
      pickedAt: pick.pickedAt || null,
      strategy: pick.strategy || null,
      claimedEntry: num(pick.priceWhenAdded),
      price: q ? q.price : null,
      changePct: q ? q.changePct : null,
      anchor,
      /* THE RULE. A return exists only when the anchor was corroborated. */
      returnPct: null,
      status: null,
      note: null,
    };

    if (!q) {
      row.status = 'NO_QUOTE';
      row.note = `no live price for ${sym}. Not a flat return — no measurement at all.`;
    } else if (anchor.status === 'MATCH') {
      row.returnPct = Math.round(((q.price - anchor.actual) / anchor.actual) * 1000) / 10;
      row.status = 'MEASURED';
      row.note = `measured from the corroborated close of ${anchor.actual} on ${row.pickedAt}`;
    } else if (anchor.status === 'MISMATCH') {
      row.status = 'UNVERIFIED_ANCHOR';
      row.note = `no return is reported. ${anchor.reason}`;
    } else {
      row.status = 'UNVERIFIABLE_ANCHOR';
      row.note = `no return is reported. ${anchor.reason}`;
    }
    rows.push(row);
  }

  const tally = rows.reduce((m, r) => { m[r.status] = (m[r.status] || 0) + 1; return m; }, {});
  const measured = rows.filter((r) => r.status === 'MEASURED');

  return {
    rows, tally,
    quotesMissing: missing, quoteError: error || null,
    measurable: measured.length,
    total: rows.length,
    /* No average, no hit rate, no "the picks returned X%". With this many
       unverified anchors any aggregate would be an average of a handful chosen
       by which rows happened to survive a data check — which is the worst
       possible selection rule. */
    aggregate: null,
    aggregateNote: measured.length === 0
      ? 'NO aggregate is reported: not one anchor could be corroborated, so there is nothing to '
      + 'average. This is not a 0% return.'
      : `NO aggregate is reported. Only ${measured.length} of ${rows.length} anchors could be `
      + 'corroborated, and averaging the survivors of a data check is a selection rule, not a result.',
    fix: 'Anchors are corroborated against the real close on the pick date. To make these measurable, '
       + 'supply a real export with a per-pick date and entry price — parseExport() ingests one, and '
       + 'needs no credentials.',
  };
}

/**
 * Ingest a pasted or exported pick list. CSV or TSV, header row required.
 *
 * Accepts the column names an InvestingPro export and a hand-made sheet both
 * plausibly use, and **reports the columns it did not recognise** rather than
 * silently dropping them — a silently dropped date column is how every row ends
 * up sharing one wrong `pickedAt`.
 */
function parseExport(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return { ok: false, reason: 'need a header row and at least one data row', stocks: {} };

  const delim = (lines[0].match(/\t/g) || []).length >= (lines[0].match(/,/g) || []).length ? '\t' : ',';
  const split = (l) => l.split(delim).map((x) => x.trim().replace(/^"|"$/g, ''));
  const head = split(lines[0]).map((h) => h.toLowerCase());

  const find = (...names) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const iSym = find('symbol', 'ticker', 'scrip');
  const iName = find('name', 'company');
  const iDate = find('date added', 'pickedat', 'added on', 'pick date', 'date');
  const iPrice = find('price when added', 'entry price', 'added price', 'price at add');
  const iStrat = find('strategy', 'model', 'pick');

  if (iSym < 0) {
    return { ok: false, stocks: {},
             reason: `no symbol column found. Saw: ${head.join(', ')}` };
  }
  const unrecognised = head.filter((h, i) => ![iSym, iName, iDate, iPrice, iStrat].includes(i));

  const stocks = {};
  const skipped = [];
  for (const line of lines.slice(1)) {
    const c = split(line);
    const sym = String(c[iSym] || '').toUpperCase().replace(/\.(NS|BO)$/, '').trim();
    if (!sym) { skipped.push(line.slice(0, 40)); continue; }
    stocks[sym] = {
      name: iName >= 0 ? c[iName] : null,
      propicks: [{
        strategy: iStrat >= 0 ? c[iStrat] : null,
        action: 'Added',
        /* Null, not today, when the export has no date. A default date is the
           exact defect that made the existing file unmeasurable. */
        pickedAt: iDate >= 0 && c[iDate] ? normDate(c[iDate]) : null,
        priceWhenAdded: iPrice >= 0 ? num(c[iPrice]) : null,
        note: 'imported from an export, not a screenshot',
      }],
    };
  }

  return {
    ok: true, stocks, count: Object.keys(stocks).length, skipped,
    columnsUsed: { symbol: head[iSym], name: head[iName] || null, date: head[iDate] || null,
                   price: head[iPrice] || null, strategy: head[iStrat] || null },
    unrecognised,
    warn: [
      iDate < 0 ? 'NO DATE COLUMN — every pick will have a null pickedAt and no return can ever be measured' : null,
      iPrice < 0 ? 'NO ENTRY-PRICE COLUMN — anchors cannot be corroborated' : null,
      unrecognised.length ? `${unrecognised.length} column(s) not recognised: ${unrecognised.join(', ')}` : null,
    ].filter(Boolean),
  };
}

/** dd/mm/yyyy, dd-mm-yyyy or an ISO date to ISO. Returns null rather than guessing. */
function normDate(s) {
  const t = String(s || '').trim();
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${String(dmy[2]).padStart(2, '0')}-${String(dmy[1]).padStart(2, '0')}`;
  const p = Date.parse(t);
  return Number.isNaN(p) ? null : new Date(p).toISOString().slice(0, 10);
}

module.exports = { ANCHOR_TOLERANCE_PCT, num, normDate, closeOn, verifyAnchor, track, parseExport };
