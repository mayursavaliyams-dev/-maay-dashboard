'use strict';
/**
 * source-links/registry.js — offline link registry for the owner's source-link file (2026-11-09).
 *
 * One row per ORIGINAL line, never merged away:
 *   id          stable: 'SL-' + sha256(exact original URL, or the redacted URL for signed links).slice(0,12)
 *   row         1-based line number in the source file (provenance)
 *   url         the exact original URL — EXCEPT signed/token links, whose secret values are replaced by
 *               '[REDACTED]' and are never fetched (status REDACTED). The secret never enters this module's output.
 *   variantKey  normalised form used ONLY to group "URL variants" (case of host, leading www., trailing slash,
 *               default port, fragment, pure tracking params). Functional query params are KEPT, so two
 *               different documents (?id=1 vs ?id=2) never collapse into one.
 *   dupOf       id of the first row with the identical URL (exact duplicate), else null
 *   variantOf   id of the first row with the same variantKey but a different URL, else null
 *
 * Fetch status / content relevance / reliability are separate fields filled later (runner.js).
 * Pure functions + a small importer; no network.
 */
const crypto = require('crypto');

/* parameters that carry a signature / token / session — value is a secret: redact and never fetch */
const SECRET_PARAMS = /^(x-sign|x-amz-signature|x-amz-credential|x-amz-security-token|signature|sig|token|access_token|auth|authkey|apikey|api_key|key|channeltoken|sessionid|session|sid_token|jwt|password|pwd|otp)$/i;
/* parameters that only track a click — safe to ignore for VARIANT grouping (never removed from the url itself) */
const TRACKING_PARAMS = /^(utm_[a-z]+|gclid|fbclid|msclkid|mc_cid|mc_eid|adgroup|campaign|adposition|banner_size|digital_medium|digital_source|keyword|matchtype|network|placement|trk|_ga|ref|ref_src|hslang|amp)$/i;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** returns { url, redacted:boolean, redactedParams:[names] } — values of secret params are replaced */
function redactUrl(raw) {
  let u; try { u = new URL(raw); } catch (_) { return { url: null, redacted: false, redactedParams: [] }; }
  const names = [];
  for (const k of [...u.searchParams.keys()]) if (SECRET_PARAMS.test(k)) names.push(k);
  if (u.username || u.password) { names.push('userinfo'); u.username = ''; u.password = ''; }
  if (!names.length) return { url: raw, redacted: false, redactedParams: [] };
  for (const k of new Set(names)) if (k !== 'userinfo') u.searchParams.set(k, 'REDACTED');
  return { url: u.toString().replace(/=REDACTED/g, '=[REDACTED]'), redacted: true, redactedParams: [...new Set(names)] };
}

function variantKey(raw) {
  let u; try { u = new URL(raw); } catch (_) { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const port = u.port && !((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) ? ':' + u.port : '';
  let p = u.pathname.replace(/\/+$/, '') || '/';
  const kept = [...u.searchParams.entries()].filter(([k]) => !TRACKING_PARAMS.test(k)).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
  const q = kept.length ? '?' + kept.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&') : '';
  return host + port + p + q;   // scheme ignored: http/https of the same doc are variants
}

/* reliability CLASS by source type (a prior about the publisher, NOT a verification of any claim) */
const CLASS_RULES = [
  [/(^|\.)(nseindia\.com|bseindia\.com|sebi\.gov\.in|rbi\.org\.in|mca\.gov\.in|pib\.gov\.in|nsdl\.co\.in|cdslindia\.com|ibbi\.gov\.in|nclt\.gov\.in|sci\.gov\.in|incometaxindia\.gov\.in)$/, 'OFFICIAL_IN'],
  [/(\.gov|\.gov\.in|\.nic\.in|federalreserve\.gov|bis\.org|imf\.org|worldbank\.org|oecd\.org|eia\.gov|ecb\.europa\.eu)$/, 'OFFICIAL_OTHER'],
  [/(^|\.)(icra\.in|careratings\.com|indiaratings\.co\.in|crisil\.com|crisilratings\.com|acuite\.in|brickworkratings\.com)$/, 'RATING_AGENCY'],
  [/(^|\.)(5paisa\.com|icicidirect\.com|motilaloswal\.com|hdfcsec\.com|hdfcsky\.com|plindia\.com|axisdirect\.in|sharekhan\.com|kotaksecurities\.com|angelone\.in|jmfl\.com|nirmalbang\.com|geojit\.com)$/, 'BROKER_RESEARCH'],
  [/(^|\.)(moneycontrol\.com|economictimes\.indiatimes\.com|business-standard\.com|livemint\.com|financialexpress\.com|thehindubusinessline\.com|reuters\.com|bloomberg\.com|ft\.com|cnbctv18\.com|ndtvprofit\.com|businesstoday\.in)$/, 'MEDIA'],
  [/(^|\.)(screener\.in|tickertape\.in|trendlyne\.com|investing\.com|marketsmojo\.com)$/, 'AGGREGATOR'],
];
function sourceClass(host) {
  const h = String(host || '').toLowerCase();
  for (const [rx, c] of CLASS_RULES) if (rx.test(h)) return c;
  return 'COMPANY_OR_OTHER';   // company IR sites and everything else — reviewed per page, not trusted by default
}

/** parse the raw file text → registry rows (pure). Blank lines are counted, not given ids. */
function parse(text) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const rows = [], byUrl = new Map(), byVariant = new Map();
  const counts = { lines: lines.length, blank: 0, invalid: 0, nonHttp: 0, redacted: 0, exactDuplicates: 0, variants: 0, unique: 0 };
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!t) { counts.blank++; return; }
    const r = { id: null, row: i + 1, url: null, host: null, scheme: null, variantKey: null, dupOf: null, variantOf: null,
      sourceClass: null, redacted: false, redactedParams: [], parseError: null, status: 'pending' };
    let u = null; try { u = new URL(t); } catch (e) { r.parseError = 'INVALID_URL'; }
    if (u && !/^https?:$/.test(u.protocol)) { r.parseError = 'NON_HTTP_SCHEME'; }
    if (r.parseError) {
      counts[r.parseError === 'INVALID_URL' ? 'invalid' : 'nonHttp']++;
      r.url = t.slice(0, 300); r.id = 'SL-' + sha('row' + (i + 1) + ':' + t).slice(0, 12); r.status = 'invalid';
      rows.push(r); return;
    }
    const red = redactUrl(t);
    r.url = red.url; r.redacted = red.redacted; r.redactedParams = red.redactedParams;
    r.host = u.hostname.toLowerCase(); r.scheme = u.protocol.slice(0, -1);
    r.sourceClass = sourceClass(r.host);
    r.variantKey = variantKey(red.url);
    r.id = 'SL-' + sha(red.redacted ? 'redacted:' + (i + 1) + ':' + red.url : t).slice(0, 12);
    if (red.redacted) { r.status = 'redacted'; counts.redacted++; }
    const exactKey = red.redacted ? null : t;
    if (exactKey && byUrl.has(exactKey)) { r.dupOf = byUrl.get(exactKey); counts.exactDuplicates++; r.status = r.status === 'pending' ? 'duplicate' : r.status; }
    else {
      if (exactKey) byUrl.set(exactKey, r.id);
      if (byVariant.has(r.variantKey)) { r.variantOf = byVariant.get(r.variantKey); counts.variants++; }
      else byVariant.set(r.variantKey, r.id);
      counts.unique++;
    }
    rows.push(r);
  });
  /* an identical URL on two rows gives the same sha id → disambiguate the duplicate row's id deterministically */
  const seen = new Set();
  for (const r of rows) { if (seen.has(r.id)) r.id = r.id + '-r' + r.row; seen.add(r.id); }
  return { rows, counts };
}

function summary(rows) {
  const by = (f) => rows.reduce((m, r) => { const k = f(r); m[k] = (m[k] || 0) + 1; return m; }, {});
  return { byStatus: by((r) => r.status), byClass: by((r) => r.sourceClass || 'n/a'), hosts: new Set(rows.map((r) => r.host).filter(Boolean)).size };
}

module.exports = { parse, redactUrl, variantKey, sourceClass, summary, SECRET_PARAMS, TRACKING_PARAMS, sha };
