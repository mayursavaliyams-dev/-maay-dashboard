'use strict';

const CACHE_MS = 15 * 60 * 1000;
const cache = new Map();

const text = html => String(html || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;|&#160;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&#8722;|&minus;/gi, '-')
  .replace(/\s+/g, ' ').trim();

const number = value => {
  const clean = text(value).replace(/,/g, '').replace(/%$/, '').trim();
  if (!clean || clean === '—' || clean === '-') return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
};

function parseQuarterlyHtml(html, limit = 12) {
  const source = String(html || '');
  const start = source.search(/<section[^>]+id=["']quarters["']/i);
  if (start < 0) return [];
  const end = source.indexOf('</section>', start);
  const section = source.slice(start, end < 0 ? source.length : end + 10);
  const dates = [...section.matchAll(/<th[^>]+data-date-key=["'](\d{4}-\d{2}-\d{2})["'][^>]*>/gi)]
    .map(m => m[1]);
  if (!dates.length) return [];

  const values = new Map();
  for (const match of section.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...match[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => m[1]);
    if (cells.length < 2) continue;
    const label = text(cells[0]).replace(/\s*\+\s*$/, '').toLowerCase();
    if (label === 'sales' || label === 'revenue') values.set('revenue', cells.slice(1).map(number));
    else if (label === 'net profit' || label === 'net income') values.set('profit', cells.slice(1).map(number));
    else if (/^eps(?: in rs)?$/.test(label)) values.set('eps', cells.slice(1).map(number));
  }

  const revenue = values.get('revenue') || [], profit = values.get('profit') || [], eps = values.get('eps') || [];
  return dates.map((date, i) => ({
    date, periodType: '3M',
    // Screener states that this table is in ₹ crore; the rest of the stock API
    // uses absolute rupees, so convert once at the boundary.
    totalRevenue: revenue[i] === null || revenue[i] === undefined ? null : revenue[i] * 1e7,
    netIncome: profit[i] === null || profit[i] === undefined ? null : profit[i] * 1e7,
    dilutedEPS: eps[i] === null || eps[i] === undefined ? null : eps[i],
  })).filter(r => r.totalRevenue !== null || r.netIncome !== null || r.dilutedEPS !== null)
    .slice(-Math.max(1, Number(limit) || 12));
}

async function fetchQuarterly(symbol, { fetchImpl = global.fetch, timeoutMs = 5000 } = {}) {
  const clean = String(symbol || '').trim().toUpperCase();
  if (!/^[A-Z0-9&-]{1,30}$/.test(clean) || typeof fetchImpl !== 'function')
    return { ok: false, rows: [], reason: 'invalid symbol or fetch unavailable', url: null };
  const hit = cache.get(clean);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const url = `https://www.screener.in/company/${encodeURIComponent(clean)}/consolidated/`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let value;
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { accept: 'text/html', 'user-agent': 'Antigravity-StockView/1.0' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const rows = parseQuarterlyHtml(await response.text(), 12);
    value = rows.length ? { ok: true, rows, reason: null, url }
      : { ok: false, rows: [], reason: 'quarterly table unavailable', url };
  } catch (error) {
    value = { ok: false, rows: [], reason: error?.name === 'AbortError' ? 'timeout' : String(error?.message || error), url };
  } finally { clearTimeout(timer); }
  cache.set(clean, { at: Date.now(), value });
  return value;
}

module.exports = { parseQuarterlyHtml, fetchQuarterly, CACHE_MS };
