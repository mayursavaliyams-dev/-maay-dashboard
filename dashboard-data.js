'use strict';

// Read-only display projections. A request time never becomes a quote time,
// unavailable values stay null, and an incomplete book never looks like zero P&L.
const number = value => value == null || value === '' || typeof value === 'boolean'
  ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const positive = value => { const n = number(value); return n > 0 ? n : null; };
const timestamp = value => {
  if (value == null || value === '') return null;
  const n = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const day = now => new Date(now + 330 * 60000).toISOString().slice(0, 10);

function historyFromCandles(candles, { now = Date.now() } = {}) {
  const rows = [], today = day(now);
  for (let index = 0; index < (candles && candles.timestamp || []).length; index++) {
    let t = number(candles.timestamp[index]);
    if (t !== null && t < 1e11) t *= 1000;
    const price = positive(candles.close && candles.close[index]);
    if (!t || price === null || t > now || day(t) !== today) continue;
    const ist = new Date(t + 330 * 60000), minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (minutes < 9 * 60 + 15 || minutes >= 15 * 60 + 30) continue;
    rows.push({ t, price });
  }
  return rows.sort((a, b) => a.t - b.t);
}

function freshness(price, at, now, marketOpen) {
  if (positive(price) === null || timestamp(at) === null) return 'missing';
  if (!marketOpen) return 'closed';
  return now - timestamp(at) <= 30000 && timestamp(at) <= now + 5000 ? 'fresh' : 'stale';
}

function normalizeIndexQuotes(metas, quotes, { now = Date.now(), receivedAt = null, connector = 'broker', marketOpen = false } = {}) {
  const lookup = new Map(Object.entries(quotes || {}).map(([key, value]) => [key.toUpperCase(), value]));
  return metas.map(meta => {
    const quote = lookup.get(String(meta.underlyingKey || meta.inst).toUpperCase()) || null;
    const price = positive(quote && quote.price);
    // A cache projection has no authority to invent a quote timestamp. Only a
    // caller that just received a source response may supply its receipt time.
    const sourceAt = quote ? timestamp(quote.at || quote.updatedAt || quote.timestamp) : null;
    const at = price !== null ? sourceAt || timestamp(receivedAt) : null;
    return {
      inst: meta.inst, instrument: meta.inst, price,
      change: price !== null ? number(quote.change) : null,
      changePct: price !== null ? number(quote.changePct) : null,
      prevClose: price !== null ? positive(quote.prevClose) : null,
      high: price !== null ? positive(quote.high) : null,
      low: price !== null ? positive(quote.low) : null,
      expiryDow: Number.isInteger(meta.expiryDow) ? meta.expiryDow : null,
      expiryToday: Number.isInteger(meta.expiryDow) ? meta.expiryDow === new Date(now + 330 * 60000).getUTCDay() : null,
      traded: meta.tradingEnabled === true,
      source: price !== null ? (quote.source || connector) : null,
      updatedAt: at ? new Date(at).toISOString() : null,
      timestampBasis: at ? quote.timestampBasis || (sourceAt ? 'source' : 'receipt') : null,
      ageMs: at ? Math.max(0, now - at) : null,
      freshness: freshness(price, at, now, marketOpen),
      error: price === null ? (quote && quote.error) || 'No quote received' : null,
    };
  });
}

function recordSample(rows, quote, { now = Date.now(), maxSamples = 500 } = {}) {
  const price = positive(quote && quote.price), at = timestamp(quote && quote.at);
  if (price === null || at === null || now - at > 30000 || at > now + 5000) return false;
  if (rows.length && at <= rows[rows.length - 1].t) return false;
  rows.push({ t: at, price, volume: number(quote.volume), source: quote.source || null });
  while (rows.length > maxSamples) rows.shift();
  return true;
}

function buildDashboard(input = {}) {
  const now = input.now || Date.now(), session = input.session || {}, today = day(now);
  const issues = [], add = (severity, code, title, detail) => issues.push({ severity, code, title, detail });
  const indices = (input.metas || []).map(meta => {
    const candidates = (input.quotes && input.quotes[meta.inst] || [])
      .filter(q => positive(q && q.price) !== null && timestamp(q.at) !== null && timestamp(q.at) <= now + 5000)
      .sort((a, b) => timestamp(b.at) - timestamp(a.at));
    const q = candidates[0] || null, price = q ? positive(q.price) : null, at = q ? timestamp(q.at) : null;
    const sameSession = q ? candidates.filter(candidate => day(timestamp(candidate.at)) === day(at)) : [];
    const reference = sameSession.find(candidate => positive(candidate.prevClose) !== null);
    const previous = q ? positive(q.prevClose) || (reference ? positive(reference.prevClose) : null) : null;
    const change = q ? number(q.change) : null;
    const hl = input.highLow && input.highLow[meta.inst];
    const bars = input.histories && input.histories[meta.inst] || [];
    const samples = input.samples && input.samples[meta.inst] || [];
    const points = new Map();
    for (const s of [...bars, ...samples]) if (timestamp(s.t) && positive(s.price) !== null && day(s.t) === today && s.t <= now) points.set(s.t, { t: s.t, price: s.price });
    const history = [...points.values()].sort((a, b) => a.t - b.t).slice(-1000);
    return {
      instrument: meta.inst, inst: meta.inst, price,
      change: change !== null ? change : previous && price !== null ? +(price - previous).toFixed(2) : null,
      changePct: q && number(q.changePct) !== null ? number(q.changePct)
        : previous && price !== null ? +((price - previous) / previous * 100).toFixed(2) : null,
      prevClose: previous,
      high: hl && hl.date === today ? positive(hl.high) : q ? positive(q.high) || positive((sameSession.find(candidate => positive(candidate.high)) || {}).high) : null,
      low: hl && hl.date === today ? positive(hl.low) : q ? positive(q.low) || positive((sameSession.find(candidate => positive(candidate.low)) || {}).low) : null,
      source: q ? q.source || null : null,
      updatedAt: at ? new Date(at).toISOString() : null,
      timestampBasis: at ? q.timestampBasis || 'receipt' : null,
      ageMs: at ? Math.max(0, now - at) : null,
      freshness: freshness(price, at, now, !!session.inMarketHours),
      traded: meta.tradingEnabled === true, history, historySource: bars.length ? 'broker-candles-and-observations' : history.length ? 'source-observations' : null,
    };
  });
  const missing = indices.filter(q => q.price === null);
  if (missing.length) add(session.inMarketHours ? 'warning' : 'info', 'MISSING_QUOTES', 'Quotes unavailable',
    missing.map(q => q.instrument).join(', ') + ' have no recorded quote.');
  const stale = indices.filter(q => q.freshness === 'stale');
  if (stale.length) add('warning', 'STALE_QUOTES', 'Prices need an update', stale.map(q => q.instrument).join(', ') + ' are older than 30 seconds.');

  const book = input.book || null;
  const positions = book && Array.isArray(book.positions) ? book.positions : [];
  const unavailable = book && Array.isArray(book.unavailable) ? book.unavailable : [];
  const known = positions.filter(p => number(p.pnl) !== null), unknown = positions.length - known.length;
  const complete = !!book && unavailable.length === 0 && unknown === 0;
  const knownUnrealized = !book ? null : known.length ? +known.reduce((sum, p) => sum + number(p.pnl), 0).toFixed(2) : positions.length ? null : 0;
  const unrealized = complete ? (knownUnrealized ?? 0) : null;
  const closed = Array.isArray(input.closed) ? input.closed.filter(p => timestamp(p.exitAt) && day(timestamp(p.exitAt)) === today) : null;
  const closedKnown = closed && closed.filter(p => number(p.finalPnlAbs) !== null);
  const realized = closed && closedKnown.length === closed.length ? +closedKnown.reduce((sum, p) => sum + number(p.finalPnlAbs), 0).toFixed(2) : null;
  if (!book || unavailable.length) add('warning', 'BOOK_UNAVAILABLE', 'Position book incomplete', unavailable.length ? unavailable.join(', ') + ' did not report their book.' : 'The position book could not be read.');
  if (unknown) add('warning', 'UNPRICED_POSITIONS', 'Some positions have no P&L', `${unknown} of ${positions.length} open positions have no reported P&L. The known subtotal is shown separately.`);
  const older = positions.filter(p => typeof p.entryAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(p.entryAt) && timestamp(p.entryAt) && day(timestamp(p.entryAt)) < today);
  if (older.length) add('warning', 'OLDER_POSITIONS', 'Older positions remain in the book', `${older.length} positions were opened before today. Review their engine ledger; they have not been removed or repriced.`);
  const gate = input.gate || null;
  const level = gate && gate.feed && gate.feed.level || 'UNKNOWN';
  if (session.inMarketHours && /CRITICAL|DEGRADED|DOWN/.test(level)) add('warning', 'FEED_HEALTH', 'Market data needs attention', `The data gate reports ${level}.`);
  const engineRows = (input.engines || []).map(e => {
    const status = e.status;
    return { key: e.key, label: e.label, available: !!status,
      enabled: status ? (status.autoEnabled ?? status.enabled ?? null) : null,
      mode: status ? (status.paperMode != null ? status.paperMode ? 'PAPER' : 'LIVE'
        : status.mode ? String(status.mode).toUpperCase() : e.paperOnly === true ? 'PAPER' : null) : null,
      openCount: book ? positions.filter(p => p.engine === e.bookKey && (!e.instrument || p.inst === e.instrument)).length : null,
      halted: status ? !!(status.halt && status.halt.halted) : null };
  });
  const inbox = input.inbox || null;
  if (!inbox || inbox.ok === false) add('warning', 'ALERTS_UNAVAILABLE', 'Inbox unavailable', inbox && inbox.error || 'The alert inbox could not be read.');
  return {
    ok: true, version: 1, generatedAt: new Date(now).toISOString(),
    market: { open: !!session.inMarketHours, label: session.inMarketHours ? 'Market open' : session.holiday ? session.holiday : session.beforeOpen ? 'Before market open' : 'Market closed',
      status: session.status || 'UNKNOWN', day: today, holiday: session.holiday || null,
      tradingDay: !!session.tradingDay, nextTradingDay: input.nextTradingDay || null },
    bot: input.bot || {}, indices,
    portfolio: { scope: 'internal_book', realizedScope: 'directional_today', realized,
      unrealized, knownUnrealized, total: realized !== null && unrealized !== null ? +(realized + unrealized).toFixed(2) : null,
      openCount: book ? positions.length : null, pricedCount: book ? known.length : null,
      unpricedCount: book ? unknown : null, complete, positions },
    feeds: { status: session.inMarketHours ? level : 'MARKET_CLOSED', actionable: !!session.inMarketHours,
      gate, items: input.feedItems || [], brokerHealth: input.brokerHealth || null },
    engines: engineRows,
    alerts: inbox && inbox.ok !== false ? (inbox.rows || []).slice(0, 12) : [],
    issues,
  };
}

module.exports = { buildDashboard, normalizeIndexQuotes, recordSample, historyFromCandles, freshness, number, timestamp };
