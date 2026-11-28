'use strict';
/**
 * event-db/corp-actions.js — NSE corporate-action text parser + price adjustment factors.
 *
 * A JS port of tej-bazaar (https://github.com/ — tej-bazaar, MIT licence, (c) its authors):
 *   pipeline/actions/parse.py   (NSE path: classify, extract details, dividend_cash, dividend alongside, parse_nse_record)
 *   pipeline/actions/factors.py (compute_factor, needs_prev_close)
 * Ported 2026-11-26 for the owner's "all add karo" (repo research step 2). BSE parsing is not ported (the bot is NSE-only).
 * Pure functions: no network, no file access. The fetch/load CLI is tools/event-db-corp-actions.js.
 *
 * Factor convention (applied to prices BEFORE the ex-date): < 1 forward split / bonus / dividend, > 1 consolidation,
 * 1.0 = no price impact (rights, buyback, demerger, merger, agm, other) or the text gave no usable ratio / amount.
 */

const NSE_NON_EQUITY_SERIES = new Set(['GS', 'GB', 'TB', 'SG']);

const RE_MONEY = /(?:\bR(?:\s?e)?s?|(?<=[a-z])(?-i:R)[es])\.?\s*:?\s*-?\s*(?:per\s+)?(\d+(?:\.\d+)?)/gi;
const RE_BARE_MONEY = new RegExp(
  String.raw`\b(?:dividend|div|distribution|special|interest|proceeds|refund)\s*[:\-]?\s*(?:\.?@\s*|s\s+)?` +
  String.raw`(?!(?:19|20)\d\d\s*(?:$|[+&]|/(?!-)))` +
  String.raw`(\d+(?:\.\d+)?)(?=\s*(?:/-)?\s*(?:per\b(?!\s*-?\s*cent)|pr\b|rs\b|consist|compris|$|[+&]|/(?!\s*\d)))`, 'gid');
const RE_BAD_DECIMAL = /(\d)\s*\.\.+\s*(\d)|(\d)\s+\.(\d)/g;
const RE_BONUS = /\bbonus\b(?:\s+issue|\s+shares\s+in\s+the\s+ratio\s+of)?\s*-?\s*(\d+)\s*:\s*(\d+)/i;
const RE_BONUS_SHORT = /\bbon\s*-?\s*(\d+)\s*:\s*(\d+)/i;
const RE_NON_EQUITY = /\b(?:(?:debentures?|ncds?|bonds?|ncrps|ccps|ocps|rps|preference|pref|dvrs?|warrants?)\b|deb(?=\d)|differential\s+voting)/i;
const RE_RIGHTS = /rights?\s+(\d+)\s*:\s*(\d+)/i;
const RE_SPLIT_FACE = new RegExp(
  String.raw`(?:(?:from|frm)\s*(?:re?s?\.?)?|re?s?\.?)\s*(\d+(?:\.\d+)?)\s*(?:/-)?\s*` +
  String.raw`(?:per\b\s*(?:(?:share|unit)s?\s*)?)?(?:each\s*)?` +
  String.raw`to\s*(?:face\s+value\s*(?:re?s?\.?)?|re?s?\.?)\s*(\d+(?:\.\d+)?)`, 'i');
const RE_DIVIDEND_WORD = /\bdiv\b|(?<!sub-)\bdiv\w*d|\bividend|\bdistributn/;
const RE_UNIT_PAYOUT = /nterest|return o[nf] capital|principal|repayment/;
const RE_AGM_AMOUNT = /(?:general\s+meeting|\bagm)\W*\bre?s?\.?\s*-?\s*\d+(?:\.\d+)?\s*(?:\/-)?\s*per\s+(?:equity\s+)?share/;
const RE_PAR_NOTE = new RegExp(
  String.raw`(?:(?:share|unit)s?\s+of\s+|face\s+value\s+(?:of\s+)?)(?:R(?:\s?e)?s?\.?)\s*:?\s*-?\s*\d+(?:\.\d+)?\s*(?:/-)?\s*(?:each)?` +
  String.raw`|(?<=\d)(?:/-)?\s+per\s+(?:equity\s+)?(?:share|unit)s?\s+R(?:\s?e)?s?\.?\s*:?\s*-?\s*\d+(?:\.\d+)?\s*(?:/-)?\s*each`, 'gi');
const RE_TOTAL_THEN_BREAKDOWN = /compris|consis|includ|break/i;
const RE_CLAUSE_BREAK = /(\/(?!-)|\+|&|\band\b)/i;
const RE_OTHER_ACTION = /\bbon(?:us)?\b|split|splt|\bfv(?:\b|spl)|face\s+value|sub-?division|consolidat|\brights?\b|\b(?:prem(?:ium)?|prm|(?:issue|exercise)\s+price)\b|(?:@\s*|\bat\s+)par\b/i;
const RE_NON_DIVIDEND_PHRASE = new RegExp(
  String.raw`\b(?:sub[\s-]+divided|divided\s+(?:into|from)|` +
  String.raw`(?:(?:no|nil)(?:\s+(?:interim|final|special))?|pari\s+passu\s+for)\s+div(?:idends?)?|` +
  String.raw`distribution\s+of\s+(?:(?!(?:cash|income|proceeds|dividends?)\b)[a-z][\w.'-]*\s+)*shares)\b`, 'gi');

const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const p2 = (n) => String(n).padStart(2, '0');
/** "19-Jan-2024" | "19 Jan 2024" | "20240119" -> "2024-01-19"; anything else -> null */
function parseDate(s) {
  if (s == null) return null;
  s = String(s).trim();
  if (!s || s === '-') return null;
  let m = /^(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{4})$/.exec(s);
  let y, mo, d;
  if (m) { y = +m[3]; mo = MON[m[2].toLowerCase()]; d = +m[1]; }
  else if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else return null;
  if (!mo) return null;
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${p2(mo)}-${p2(d)}`;
}

const namesDividend = (t) => t.includes('dividend') || t.includes('distribution') || RE_DIVIDEND_WORD.test(t);

function classify(text) {
  const t = String(text || '').toLowerCase();
  if (t.includes('split') || t.includes('splt') || /\bfv\s*spl/.test(t) || t.includes('sub-division') || t.includes('subdivision')
    || /consolidation of (?:equity )?shares/.test(t) || t.includes('share consolidation')) return 'split';
  if (/\bbonus\b/.test(t)) return 'bonus';
  if (/\brights?\b/.test(t)) return 'rights';
  if (namesDividend(t)) return 'dividend';
  if (t.includes('buy back') || t.includes('buyback')) return 'buyback';
  if (t.includes('demerger') || t.includes('spin off') || t.includes('spin-off')) return 'demerger';
  if (t.includes('merger') || t.includes('amalgamation')) return 'merger';
  if (RE_UNIT_PAYOUT.test(t) && !/\b(?:reduction|scheme)\b/.test(t) && dividendCash(text) !== null) return 'dividend';
  if (t.includes('general meeting') || /\b[ae]\.?g\.?m\.?\b/.test(t)) return RE_AGM_AMOUNT.test(t) ? 'dividend' : 'agm';
  return 'other';
}

function bonusRatio(text) {
  if (RE_NON_EQUITY.test(text)) return [null, null];
  const m = RE_BONUS.exec(text) || RE_BONUS_SHORT.exec(text);
  return m ? [Number(m[1]), Number(m[2])] : [null, null];
}

/** -> [ratioNum, ratioDen, cash, fvFrom, fvTo] */
function extractDetails(type, text) {
  if (type === 'bonus') {
    const [n, d] = bonusRatio(text);
    if (n !== null) return [n, d, null, null, null];
  } else if (type === 'rights') {
    const m = RE_RIGHTS.exec(text);
    if (m) return [Number(m[1]), Number(m[2]), null, null, null];
  } else if (type === 'split') {
    const m = RE_SPLIT_FACE.exec(text);
    if (m) { const [n, d] = bonusRatio(text); return [n, d, null, Number(m[1]), Number(m[2])]; }
  } else if (type === 'dividend') {
    const c = dividendCash(text);
    if (c !== null) return [null, null, c, null, null];
  }
  return [null, null, null, null, null];
}

function amount(digits) {
  if (/^0\d{2,}$/.test(digits)) return Number('0.' + digits.slice(1));
  return Number(digits);
}
const count = (s, ch, end) => { let n = 0; for (let i = 0; i < end && i < s.length; i++) if (s[i] === ch) n++; return n; };
const bracketDepth = (text, pos) => count(text, '(', pos) - count(text, ')', pos);
const isClose = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
const round4 = (x) => Math.round(x * 1e4) / 1e4;

/** cash per share going ex on the date (summed when several payouts; the stated total when it is broken down) */
function dividendCash(text) {
  let cleaned = String(text || '').replace(RE_BAD_DECIMAL, (_, a, b, c, d) => `${a || c}.${b || d}`);
  cleaned = cleaned.replace(RE_PAR_NOTE, ' ');
  const found = [];
  for (const m of cleaned.matchAll(RE_MONEY)) found.push([m.index, m[1]]);
  for (const m of cleaned.matchAll(RE_BARE_MONEY)) found.push([m.indices[1][0], m[1]]);
  found.sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0));
  const amounts = found.map(([, d]) => amount(d));
  if (!amounts.length) return null;
  if (amounts.length === 1) return amounts[0];
  if (RE_TOTAL_THEN_BREAKDOWN.test(cleaned)) return amounts[0];
  const depth = bracketDepth(cleaned, found[0][0]);
  const rest = amounts.slice(1).reduce((s, x) => s + x, 0);
  if (found.slice(1).every(([pos]) => bracketDepth(cleaned, pos) > depth) && isClose(rest, amounts[0])) return amounts[0];
  return round4(amounts.reduce((s, x) => s + x, 0));
}

function dividendAlongside(type, text) {
  if (type !== 'bonus' && type !== 'split' && type !== 'rights') return null;
  const kept = []; let declares = false;
  String(text || '').split(RE_CLAUSE_BREAK).forEach((part, i) => {
    if (i % 2) { kept.push(part.toLowerCase() === 'and' ? '&' : part); return; }
    let mentions = 0;
    const clause = part.replace(RE_NON_DIVIDEND_PHRASE, () => { mentions++; return ''; });
    if (namesDividend(clause.toLowerCase())) declares = true;
    else if (mentions || RE_OTHER_ACTION.test(clause) || RE_SPLIT_FACE.test(clause)) return;
    kept.push(clause);
  });
  return declares ? dividendCash(kept.join('')) : null;
}

/** one NSE corporates-corporateActions JSON record -> 0, 1 or 2 actions */
function parseNseRecord(rec) {
  const series = String((rec && rec.series) || '').trim().toUpperCase();
  if (NSE_NON_EQUITY_SERIES.has(series)) return [];
  const subject = String((rec && rec.subject) || '').trim();
  const exDate = parseDate(rec && rec.exDate);
  if (!exDate) return [];
  const type = classify(subject);
  const [ratioNum, ratioDen, cash, fvFrom, fvTo] = extractDetails(type, subject);
  const a = { exchange: 'NSE', symbol: String(rec.symbol || '').trim(), isin: String(rec.isin || '').trim() || null, company: String(rec.comp || '').trim(),
    exDate, recordDate: parseDate(rec.recDate), type, ratioNum, ratioDen, cash, fvFrom, fvTo, rawSubject: subject };
  const extra = dividendAlongside(type, subject);
  if (extra === null) return [a];
  return [a, { ...a, type: 'dividend', ratioNum: null, ratioDen: null, cash: extra, fvFrom: null, fvTo: null }];
}

/** multiplier for prices before the ex-date (1.0 when the data needed is missing) */
function computeFactor(a, prevClose = null) {
  const t = a && a.type;
  if (t === 'split') {
    if (a.fvFrom == null || a.fvTo == null || !(a.fvFrom > 0)) return 1.0;
    let f = a.fvTo / a.fvFrom;
    if (a.ratioNum != null && a.ratioDen != null && a.ratioNum + a.ratioDen > 0) f *= a.ratioDen / (a.ratioNum + a.ratioDen);
    return f;
  }
  if (t === 'bonus') {
    if (a.ratioNum == null || a.ratioDen == null || a.ratioNum + a.ratioDen <= 0) return 1.0;
    return a.ratioDen / (a.ratioNum + a.ratioDen);
  }
  if (t === 'dividend') {
    if (a.cash == null || prevClose == null || !(prevClose > 0)) return 1.0;
    const adj = (prevClose - a.cash) / prevClose;
    return adj <= 0 || !Number.isFinite(adj) ? 1.0 : adj;
  }
  return 1.0;
}
const needsPrevClose = (a) => a.type === 'dividend' && a.cash != null;

module.exports = { parseDate, classify, extractDetails, dividendCash, dividendAlongside, parseNseRecord, computeFactor, needsPrevClose };
