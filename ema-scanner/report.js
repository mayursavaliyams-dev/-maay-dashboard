'use strict';
/**
 * ema-scanner/report — Step 6: outcome measurement and the daily report.
 *
 * MEASURE: for every cross card (ELIGIBLE, WATCH and BLOCKED alike) the underlying's
 * move N closed bars later, signed in the card's direction (+ = the move went the
 * way the cross pointed). This is written AFTER the fact — it is the one place where
 * reading later bars is the point — and it never feeds back into a live signal.
 *
 * The report says what happened. It does not say what to do. Numbers that are not
 * known are "—" (null), never 0. It is written in simple Gujarati for the owner, with
 * numbers, symbols and code names in English.
 */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const fmt = (v, suf = '') => (isNum(v) ? `${r2(v)}${suf}` : '—');

/** { [N]: { movePct, mfePct, maePct } | null } for a card, from the closed bars of its tf. */
function measure(card, bars, cfg) {
  const i = bars.findIndex((b) => b.t === card.barT);
  const out = {};
  const sign = card.cross === 'UP' ? 1 : -1;
  for (const N of cfg.measure.horizonBars) {
    if (i < 0 || i + N >= bars.length) { out[N] = null; continue; }
    const c0 = bars[i].c;
    let mfe = -Infinity, mae = Infinity;
    for (let k = i + 1; k <= i + N; k++) {
      const hi = sign * ((sign > 0 ? bars[k].h : bars[k].l) - c0) / c0 * 100;
      const lo = sign * ((sign > 0 ? bars[k].l : bars[k].h) - c0) / c0 * 100;
      mfe = Math.max(mfe, hi); mae = Math.min(mae, lo);
    }
    out[N] = { movePct: r2(sign * (bars[i + N].c - c0) / c0 * 100), mfePct: r2(mfe), maePct: r2(mae) };
  }
  return out;
}

/**
 * Option premium move: same direction logic as equity, but on the option CONTRACT's
 * premium (not the underlying). Uses the leg's own builder history.
 * Returns { [N]: { movePct, mfePct, maePct } | null } for optCrosses horizon bars.
 */
function measureOptPremium(ev, leg, t, cfg) {
  if (!leg || !leg.builder) return {};
  const bars = leg.builder.build(ev.tf, t);
  if (!bars.length) return {};
  const i = bars.findIndex((b) => b.t === ev.barT);
  if (i < 0) return {};
  const out = {};
  const sign = ev.cross === 'UP' ? 1 : -1;
  for (const N of cfg.measure.horizonBars) {
    if (i + N >= bars.length) { out[N] = null; continue; }
    const c0 = bars[i].c;
    if (!isNum(c0) || c0 <= 0) { out[N] = null; continue; }
    let mfe = -Infinity, mae = Infinity;
    for (let k = i + 1; k <= i + N; k++) {
      const hi = sign * ((sign > 0 ? bars[k].h : bars[k].l) - c0) / c0 * 100;
      const lo = sign * ((sign > 0 ? bars[k].l : bars[k].h) - c0) / c0 * 100;
      mfe = Math.max(mfe, hi); mae = Math.min(mae, lo);
    }
    out[N] = { movePct: r2(sign * (bars[i + N].c - c0) / c0 * 100), mfePct: r2(mfe), maePct: r2(mae) };
  }
  return out;
}

function groupStats(cards, N) {
  const xs = cards.map((c) => c.outcome && c.outcome[N] ? c.outcome[N].movePct : null).filter(isNum);
  if (!xs.length) return { n: 0, measured: 0, avgMovePct: null, hitRatePct: null };
  return {
    n: cards.length, measured: xs.length,
    avgMovePct: r2(xs.reduce((a, b) => a + b, 0) / xs.length),
    hitRatePct: r2((100 * xs.filter((x) => x > 0).length) / xs.length),
  };
}

/**
 * Build the day report.
 * input = { day, cards: [card + {outcome}], book: { open, closed, rejected }, health: {...} }
 */
function build(input, cfg) {
  const { day, cards = [], book = { open: [], closed: [], rejected: [] }, health = {} } = input;
  const states = ['ELIGIBLE', 'WATCH', 'BLOCKED'];
  const byState = Object.fromEntries(states.map((s) => [s, cards.filter((c) => c.state === s)]));
  const byTf = {};
  for (const tf of cfg.timeframes.signalMin) byTf[tf] = Object.fromEntries(states.map((s) => [s, cards.filter((c) => c.tf === tf && c.state === s).length]));
  const gateCounts = {};
  for (const c of byState.BLOCKED) for (const g of c.blockedBy || []) gateCounts[g] = (gateCounts[g] || 0) + 1;
  const measureTable = {};
  for (const N of cfg.measure.horizonBars) measureTable[N] = Object.fromEntries(states.map((s) => [s, groupStats(byState[s], N)]));

  const closed = book.closed || [];
  const resolved = closed.filter((p) => p.status === 'CLOSED');
  const sum = (k) => (resolved.length && resolved.every((p) => isNum(p[k])) ? r2(resolved.reduce((a, p) => a + p[k], 0)) : null);
  const trades = {
    opened: closed.length + (book.open || []).length,
    closed: resolved.length,
    unresolved: closed.filter((p) => p.status === 'UNRESOLVED').length,
    stillOpen: (book.open || []).length,
    wins: resolved.filter((p) => p.gross > 0).length,
    grossRs: sum('gross'), chargesRs: sum('charges'), netRs: sum('net'),
    avgR: resolved.length && resolved.every((p) => isNum(p.r)) ? r2(resolved.reduce((a, p) => a + p.r, 0) / resolved.length) : null,
    byExit: closed.reduce((m, p) => { m[p.exitReason] = (m[p.exitReason] || 0) + 1; return m; }, {}),
    estimatedExits: closed.filter((p) => p.exitEstimated).length,
    rejected: (book.rejected || []).length,
  };

  const json = {
    day, generatedAt: new Date().toISOString(), engine: 'ema-scanner',
    crosses: { total: cards.length, ELIGIBLE: byState.ELIGIBLE.length, WATCH: byState.WATCH.length, BLOCKED: byState.BLOCKED.length, byTf },
    blockedByGate: gateCounts, measure: measureTable, trades,
    positions: closed.map((p) => ({ id: p.id, symbol: p.symbol, tf: p.tf, leg: p.leg, strike: p.strike, expiry: p.expiry, lots: p.lots, entry: p.entry, exit: p.exit, exitReason: p.exitReason, exitEstimated: p.exitEstimated, gross: p.gross, charges: p.charges, net: p.net, r: p.r, status: p.status })),
    health,
    honesty: [
      'Paper only — no order was placed.',
      'Directional option buying has no measured edge in this repo (PF 0.94, MASTER_PROMPT §2). This report is the measurement.',
      'charges.js rates are UNKNOWN (E1): net ₹ is an estimate.',
      `Option volume unit ${cfg.option.volumeUnitVerified ? 'verified' : 'UNVERIFIED (D9)'}; futures OI unit ${cfg.context.futOiUnitVerified ? 'verified' : 'UNVERIFIED (F4)'}.`,
    ],
  };
  return { json, markdown: markdown(json, cfg) };
}

function markdown(j, cfg) {
  const L = [];
  const T = j.trades;
  L.push(`# EMA 9/21 scanner — દિવસનો રિપોર્ટ ${j.day}`);
  L.push('');
  L.push('**ફક્ત કાગળ પર. કોઈ ઓર્ડર મુકાયો નથી. આ ખરીદ/વેચાણ સલાહ નથી.**');
  L.push('');
  L.push('## 1. આજે કેટલા crossing થયા');
  L.push(`કુલ ${j.crosses.total}: ELIGIBLE ${j.crosses.ELIGIBLE} · WATCH ${j.crosses.WATCH} · BLOCKED ${j.crosses.BLOCKED}`);
  L.push('');
  L.push('| Timeframe | ELIGIBLE | WATCH | BLOCKED |');
  L.push('|---|---|---|---|');
  for (const [tf, v] of Object.entries(j.crosses.byTf)) L.push(`| ${tf}m | ${v.ELIGIBLE} | ${v.WATCH} | ${v.BLOCKED} |`);
  L.push('');
  L.push('## 2. કયા gate એ સૌથી વધુ રોક્યા');
  const g = Object.entries(j.blockedByGate).sort((a, b) => b[1] - a[1]);
  L.push(g.length ? g.map(([k, n]) => `- ${k}: ${n}`).join('\n') : '- કોઈ નહીં');
  L.push('');
  L.push('## 3. Crossing પછી ભાવ કેટલો ચાલ્યો (માપ, દાવો નહીં)');
  L.push('+ એટલે crossing ની દિશામાં ચાલ્યો. "hit %" = કેટલા crossing માં ભાવ એ દિશામાં ગયો.');
  L.push('');
  L.push('| પછી કેટલી candle | સ્થિતિ | કેટલા માપ્યા | સરેરાશ ચાલ % | hit % |');
  L.push('|---|---|---|---|---|');
  for (const [N, m] of Object.entries(j.measure)) for (const [s, v] of Object.entries(m)) L.push(`| ${N} | ${s} | ${v.measured} | ${fmt(v.avgMovePct, '%')} | ${fmt(v.hitRatePct, '%')} |`);
  L.push('');
  L.push('## 4. કાગળ પરના trade');
  L.push(`ખૂલ્યા ${T.opened} · બંધ ${T.closed} · હજી ખુલ્લા ${T.stillOpen} · નક્કી ન થયા (UNRESOLVED) ${T.unresolved} · નકાર્યા ${T.rejected}`);
  L.push(`નફાવાળા ${T.wins} / ${T.closed} · કુલ gross ₹${fmt(T.grossRs)} · charges ₹${fmt(T.chargesRs)} (અંદાજ) · net ₹${fmt(T.netRs)} (અંદાજ) · સરેરાશ R ${fmt(T.avgR)}`);
  if (T.estimatedExits) L.push(`${T.estimatedExits} trade નો બહાર નીકળવાનો ભાવ bid ન હોવાથી LTP પરથી લીધો છે (અંદાજ).`);
  L.push('');
  if (j.positions.length) {
    L.push('| Stock | TF | Leg | Strike | Expiry | Lots | Entry | Exit | કારણ | Gross ₹ | Net ₹ | R |');
    L.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const p of j.positions) L.push(`| ${p.symbol} | ${p.tf}m | ${p.leg} | ${p.strike} | ${p.expiry} | ${p.lots} | ${fmt(p.entry)} | ${fmt(p.exit)}${p.exitEstimated ? ' (અંદાજ)' : ''} | ${p.exitReason} | ${fmt(p.gross)} | ${fmt(p.net)} | ${fmt(p.r)} |`);
    L.push('');
  }
  L.push('## 5. Data ની તંદુરસ્તી');
  const h = j.health || {};
  L.push(`Quote polls ${fmt(h.polls)} · quote ન મળ્યા ${fmt(h.quoteMisses)} · Dhan 1-min ફરી વાંચ્યા ${fmt(h.exactReads)} · બજેટ પૂરું થતાં છોડ્યા ${fmt(h.exactSkipped)} · ભૂલો ${fmt(h.errors)}`);
  L.push('');
  L.push('## 6. પ્રામાણિક નોંધ');
  L.push('- Directional option buying માં આ repo માં માપેલો ફાયદો નથી (PF 0.94). આ રિપોર્ટ એ જ માપે છે.');
  L.push('- Charges ના દર પાકા નથી (E1), એટલે net ₹ અંદાજ છે.');
  L.push(`- Option volume નો એકમ ${cfg.option.volumeUnitVerified ? 'ચકાસાયેલો છે' : 'હજી ચકાસાયો નથી (D9)'}.`);
  L.push('- "—" એટલે ડેટા મળ્યો નથી; એ 0 નથી.');
  return L.join('\n') + '\n';
}

module.exports = { measure, measureOptPremium, groupStats, build, markdown };
