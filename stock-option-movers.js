'use strict';
/**
 * stock-option-movers — the two questions an F&O monitor for STOCK OPTIONS has
 * to answer, kept apart because they are answered by different evidence:
 *
 *   MOVED    which single-stock option has actually moved, in the PREMIUM, with
 *            every number carrying where it came from.
 *   COMING   which stock has a catalyst scheduled, so a move is more likely than
 *            usual — with the measured amount of "more likely", not a promise.
 *
 * WHY THE PREMIUM AND NOT THE STOCK
 *
 * `stock-moments.js` answers "is this STOCK having its moment" from price,
 * volume and chain confirmation. That is a different question. A stock up 2% can
 * leave its call up 60% or down 10% depending on where the strike sits and what
 * implied volatility did. The owner trades the option, so the mover list is
 * ranked on the option.
 *
 * WHAT IS MEASURED AND WHAT IS NOT
 *
 * MOVED is arithmetic on two observations of the same contract. Nothing is
 * predicted. COMING rests on one measurement, POOLED over two windows after the
 * first one failed to replicate: a scheduled F&O board-meeting day moved >= 5%
 * on 6.07% of 428 symbol-days against 2.43% on non-meeting symbol-days of the
 * SAME dates — 2.50x, 95% CI 1.71x-3.68x, z = 4.76. (docs/160 published 4.4x
 * from 2026-07-01..09-16 alone; a 2026-04-01..06-30 holdout gave 1.67x at 1.7
 * sigma, not significant, so that figure is retracted as a standalone claim.)
 * That is the DAY being more likely. The same measurement found the median
 * meeting day moves 1.33% and direction was 9 up / 6 down, so COMING carries no
 * side and no size, and it says so on every row.
 *
 * THE RULES THAT KEEP IT HONEST
 *
 *   - No sweep has run  ->  UNEVALUABLE, never "nothing moved". The store is
 *     filled only inside the live process; a fresh boot has no history at all.
 *   - The ATM strike changed since the comparison point -> the percentage is
 *     NULL, not a number. Two different contracts are not one price series.
 *   - A premium under `minPremium` is not given a percentage: 0.30 -> 0.60 is
 *     +100% and is noise on a lot that cannot be exited.
 *   - The bid-ask spread is carried beside every move, because a 25% move on a
 *     30%-wide quote is not a 25% gain.
 *   - Thresholds are judgements, disclosed on the record, with no measured
 *     false-positive rate.
 */

const DEFAULTS = Object.freeze({
  sinceOpenPct: 20,     // ATM premium change since the day's first sweep
  sinceSweepPct: 10,    // ... since the previous sweep
  minPremium: 2,        // below this a percentage is noise
  ivPts: 3,             // ATM IV change worth naming
});

const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
const pctOf = (now_, then_) => ((now_ !== null && then_ !== null && then_ > 0) ? r2(((now_ - then_) / then_) * 100) : null);

/**
 * Premium change for one leg against an earlier record of the same day.
 * @returns {{pct:number|null, from:number|null, to:number|null, why:string}}
 */
function legMove(cur, old, leg, minPremium) {
  const key = leg === 'ce' ? 'atmCeLtp' : 'atmPeLtp';
  if (!cur || !cur.ind) return { pct: null, from: null, to: null, why: 'no current record' };
  if (!old || !old.ind) return { pct: null, from: null, to: null, why: 'no earlier record of this day to compare against' };
  const kNow = cur.ind.atmStrike ? cur.ind.atmStrike.v : null;
  const kThen = old.ind.atmStrike ? old.ind.atmStrike.v : null;
  if (kNow === null || kThen === null) return { pct: null, from: null, to: null, why: 'the ATM strike is unknown in one of the two records' };
  if (kNow !== kThen) {
    return { pct: null, from: old.ind[key] ? old.ind[key].v : null, to: cur.ind[key] ? cur.ind[key].v : null,
             why: `the ATM strike moved ${kThen} -> ${kNow}, so these are two different contracts and no percentage is computed` };
  }
  const to = cur.ind[key] ? num(cur.ind[key].v) : null;
  const from = old.ind[key] ? num(old.ind[key].v) : null;
  if (from === null || to === null) return { pct: null, from, to, why: 'the premium is missing in one of the two records' };
  if (from < minPremium) return { pct: null, from, to, why: `the earlier premium was ${from}, under the ${minPremium} floor — a percentage on it is noise` };
  return { pct: pctOf(to, from), from, to, why: `ATM ${kNow} ${leg.toUpperCase()} ${from} -> ${to}` };
}

/**
 * @param {object} args
 * @param {Map} args.latest     symbol -> newest stock-options record
 * @param {Map} args.dayFirst   symbol -> first good record of the day
 * @param {Map} [args.quotes]   symbol -> fo-stockdata quote, for the stock's own move
 * @param {object} [args.opts]  threshold overrides
 */
function movers({ latest, dayFirst, quotes, opts = {}, now = Date.now() } = {}) {
  const T = { ...DEFAULTS, ...opts };
  const have = latest && latest.size ? latest.size : 0;
  if (!have) {
    return {
      at: new Date(now).toISOString(), evaluable: false, rows: [], counts: {},
      thresholds: T,
      why: 'no stock-options sweep has completed in this process. This is NOT "no option moved" — '
         + 'the chain has not been read even once. The sweep runs only inside the live server, '
         + 'inside market hours; a process that has just started has no history to compare.',
    };
  }

  const rows = [];
  for (const [symbol, rec] of latest) {
    const first = dayFirst && dayFirst.get ? dayFirst.get(symbol) : null;
    const q = quotes && quotes.get ? quotes.get(symbol) : null;

    if (!rec || !rec.ok || !rec.ind) {
      rows.push({ symbol, verdict: 'UNEVALUABLE', why: rec && rec.reason ? `chain unreadable: ${rec.reason}` : 'no usable record',
                  lastAttemptFailed: rec ? rec.lastAttemptFailed || null : null, lines: [], at: rec ? new Date(rec.at).toISOString() : null });
      continue;
    }

    const openCe = legMove(rec, first, 'ce', T.minPremium);
    const openPe = legMove(rec, first, 'pe', T.minPremium);
    const sweepCe = { pct: rec.delta ? rec.delta.atmCeLtpPct : null, why: rec.delta ? rec.delta.src : 'first record of the day — no previous sweep' };
    const sweepPe = { pct: rec.delta ? rec.delta.atmPeLtpPct : null, why: rec.delta ? rec.delta.src : 'first record of the day — no previous sweep' };

    const best = [openCe.pct, openPe.pct, sweepCe.pct, sweepPe.pct].filter((x) => x !== null).map(Math.abs);
    const hitOpen = [openCe.pct, openPe.pct].some((p) => p !== null && Math.abs(p) >= T.sinceOpenPct);
    const hitSweep = [sweepCe.pct, sweepPe.pct].some((p) => p !== null && Math.abs(p) >= T.sinceSweepPct);
    const anyNumber = best.length > 0;

    const L = [];
    const push = (kind, what, measured, rule, src) => L.push({ kind, what, measured, rule, src });
    push('premium-since-open', 'ATM call since the first sweep of the day',
      openCe.pct === null ? null : `${openCe.pct}%`, `|change| >= ${T.sinceOpenPct}%`, `stock-options record — ${openCe.why}`);
    push('premium-since-open', 'ATM put since the first sweep of the day',
      openPe.pct === null ? null : `${openPe.pct}%`, `|change| >= ${T.sinceOpenPct}%`, `stock-options record — ${openPe.why}`);
    push('premium-since-sweep', 'ATM call since the previous sweep',
      sweepCe.pct === null ? null : `${sweepCe.pct}%`, `|change| >= ${T.sinceSweepPct}%`, sweepCe.why);
    push('premium-since-sweep', 'ATM put since the previous sweep',
      sweepPe.pct === null ? null : `${sweepPe.pct}%`, `|change| >= ${T.sinceSweepPct}%`, sweepPe.why);
    const spreadCe = rec.ind.atmCeSpreadPct ? rec.ind.atmCeSpreadPct.v : null;
    const spreadPe = rec.ind.atmPeSpreadPct ? rec.ind.atmPeSpreadPct.v : null;
    push('cost', 'bid-ask on the ATM legs',
      `call ${spreadCe === null ? 'unknown' : spreadCe + '%'} · put ${spreadPe === null ? 'unknown' : spreadPe + '%'}`,
      'a move smaller than the spread is not a gain',
      'stock-options record — (ask - bid) / mid');
    push('open-interest', 'ATM chain open interest since the previous sweep',
      rec.delta ? `call ${rec.delta.ceOiPct === null ? 'null' : rec.delta.ceOiPct + '%'} · put ${rec.delta.peOiPct === null ? 'null' : rec.delta.peOiPct + '%'}` : null,
      'context only — no threshold', rec.delta ? rec.delta.src : 'no previous sweep');
    push('implied-vol', 'ATM implied volatility since the previous sweep',
      rec.delta && rec.delta.atmIv !== null ? `${rec.delta.atmIv} pts` : null, `worth naming at ${T.ivPts} pts`,
      rec.delta ? rec.delta.src : 'no previous sweep');
    push('stock', 'the underlying today',
      q && num(q.changePct) !== null ? `${r2(num(q.changePct))}%` : null, 'context only — the option is the trade',
      q ? 'fo-stockdata (Yahoo quote)' : 'no quote for this symbol');

    let verdict, why;
    if (!anyNumber) {
      verdict = 'UNEVALUABLE';
      why = openCe.why === openPe.why ? openCe.why : 'no comparable premium pair — see the lines for which side is missing';
    } else if (hitOpen || hitSweep) {
      verdict = 'MOVED';
      why = hitOpen ? 'the ATM premium moved past the day threshold' : 'the ATM premium moved past the sweep threshold';
    } else { verdict = 'QUIET'; why = 'the ATM premium has not moved past either threshold'; }

    rows.push({
      symbol, verdict, why,
      at: new Date(rec.at).toISOString(),
      spot: rec.ind.spot ? rec.ind.spot.v : null,
      expiry: rec.ind.expiry ? rec.ind.expiry.v : null,
      atmStrike: rec.ind.atmStrike ? rec.ind.atmStrike.v : null,
      ce: { ltp: rec.ind.atmCeLtp ? rec.ind.atmCeLtp.v : null, sinceOpenPct: openCe.pct, sinceSweepPct: sweepCe.pct, spreadPct: spreadCe },
      pe: { ltp: rec.ind.atmPeLtp ? rec.ind.atmPeLtp.v : null, sinceOpenPct: openPe.pct, sinceSweepPct: sweepPe.pct, spreadPct: spreadPe },
      biggestMovePct: best.length ? Math.max(...best) : null,
      stockPct: q ? r2(num(q.changePct)) : null,
      pcrOi: rec.ind.pcrOi ? rec.ind.pcrOi.v : null,
      maxPain: rec.ind.maxPain ? rec.ind.maxPain.v : null,
      lot: rec.master ? rec.master.lot : null,
      banToday: rec.master ? rec.master.banToday : null,
      lines: L,
    });
  }

  const rank = { MOVED: 0, QUIET: 1, UNEVALUABLE: 2 };
  rows.sort((a, b) => (rank[a.verdict] - rank[b.verdict])
    || ((b.biggestMovePct ?? -1) - (a.biggestMovePct ?? -1))
    || a.symbol.localeCompare(b.symbol));
  const counts = {};
  for (const r of rows) counts[r.verdict] = (counts[r.verdict] || 0) + 1;
  return {
    at: new Date(now).toISOString(), evaluable: true, rows, counts, thresholds: T,
    why: 'MOVED is arithmetic on two readings of the SAME contract. A null percentage means the two '
       + 'readings are not comparable, and the line says which. Nothing here is a prediction.',
  };
}

/**
 * The scheduled side. `calendar` is a catalyst-calendar.CatalystCalendar.
 */
/**
 * @param {object} a
 * @param {object} a.calendar   a CatalystCalendar
 * @param {number} [a.days]     horizon
 * @param {Map}    [a.latest]   the option store, to say whether a chain is held
 * @param {object} [a.forecasts] fo-watch's `state.forecasted`, keyed `SYMBOL|DATE`.
 *   Supplied so each row can say whether THIS claim is registered in the
 *   calibration ledger. Without it the row says the link is unknown - it never
 *   says "not registered", because an absent map is not evidence of an absent
 *   forecast.
 */
function coming({ calendar, days = 7, latest = null, forecasts = null, now = Date.now() } = {}) {
  if (!calendar) {
    return { at: new Date(now).toISOString(), evaluable: false, rows: [],
             why: 'no catalyst calendar supplied' };
  }
  const up = calendar.upcoming(days, { foOnly: true });
  const st = calendar.status();
  const rows = up.map((m) => ({
    symbol: m.symbol, date: m.date, noticeDays: m.noticeDays, kind: m.kind,
    purpose: m.purpose, company: m.company,
    haveChain: !!(latest && latest.get && latest.get(m.symbol)),
    /* The measured claim, attached to every row so it cannot be read as a forecast.
       Passed THROUGH from the calendar rather than restated: when the lift was
       re-derived on a holdout and fell from 4.4x to a pooled 2.50x, a row that
       named its own numbers would have gone on showing the retracted one. */
    measured: {
      basis: st.measured.window,
      meetingDayBigMoveRatePct: st.measured.meetingRatePct,
      otherDaySameDatesPct: st.measured.controlRatePct,
      lift: st.measured.lift,
      ci95: st.measured.ci95 || null,
      z: st.measured.z === undefined ? null : st.measured.z,
      sigmaExcess: st.measured.sigmaExcess,
      medianAbsMovePct: st.measured.medianAbsMovePct,
      inSample: st.measured.inSample || null,
      outOfSample: st.measured.outOfSample || null,
      note: st.measured.note || null,
    },
    /* IS THIS CLAIM BEING SCORED? The same board-meeting day is pre-registered
       in the calibration ledger by fo-watch. A row that shows the claim without
       saying whether anyone will ever check it is the unfalsifiable number the
       design forbids. Three states, never two: registered, not registered, or
       not known because no map was supplied. */
    forecast: !forecasts
      ? { registered: null, why: 'no forecast map was supplied to this call, so whether this day is being scored is UNKNOWN - not "no"' }
      : forecasts[`${m.symbol}|${m.date}`]
        ? { registered: true, id: forecasts[`${m.symbol}|${m.date}`].id || null,
            anchorPrice: forecasts[`${m.symbol}|${m.date}`].anchorPrice === undefined ? null : forecasts[`${m.symbol}|${m.date}`].anchorPrice,
            why: 'pre-registered in the calibration ledger before the meeting-day open; it will be scored after the close' }
        : { registered: false, why: 'not registered yet - the evening pass registers it, and only while a quote exists to anchor the move against' },
    says: 'the DAY is more likely to be big. Not the size and not the side.',
  }));
  return {
    at: new Date(now).toISOString(),
    evaluable: !!(st.lastRefresh && st.lastRefresh.bmOk),
    refreshed: st.lastRefresh || null,
    rows, days,
    notice: st.notice,
    why: st.lastRefresh && st.lastRefresh.bmOk
      ? 'scheduled board meetings for F&O names, from the exchange'
      : `the board-meeting feed has not answered in this process (${(st.lastRefresh && st.lastRefresh.bmReason) || 'NOT_CALLED'}) — an empty list here is not "nothing scheduled"`,
  };
}

module.exports = { DEFAULTS, movers, coming, legMove };
