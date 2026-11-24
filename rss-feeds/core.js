'use strict';
/**
 * rss-feeds/core.js — RSS / Atom / RDF feeds the owner adds (Claude chat 24-11 "RSS FEEDS, Feeder-like"). INFO_ONLY,
 * no AI call. Pure parts + one guarded GET. Used by rss-feeds/mount.js.
 *
 *   checkUrl / safeGet  http(s) only, ports 80/443 only, no userinfo, every DNS answer must be public (blocks
 *                       localhost, 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, ::1, fc00::/7, fe80::/10,
 *                       v4-mapped), ≤ 3 redirects each re-checked, 10 s, 2 MB, the socket is pinned to the checked
 *                       address; only text is read — nothing is executed
 *   parseFeed           strict-enough XML scan for RSS 2.0 <item>, RSS 1.0/RDF <item rdf:about>, Atom <entry>
 *   verify              VERIFIED / WARN / FAILED with reasons (items, dates, freshness, duplicates, F&O match, timing)
 *   itemKey             guid → link → sha1(title|date) for dedupe
 *   toNews              {sym, t (published, epoch ms), receivedAt, title, source, url, key, lateFeed, tSource}
 */
const crypto = require('crypto');
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');

const UA = 'Expiry-Friday-5x-RSS/1.0 (local INFO_ONLY news reader)';
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

/* ---------- URL safety ---------- */
function v4Blocked(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((x) => !(x >= 0 && x <= 255))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
function v6Blocked(ip) {
  const s = ip.toLowerCase();
  if (s === '::' || s === '::1') return true;
  const m = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (m) return v4Blocked(m[1]);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s) || s.startsWith('64:ff9b:') || s.startsWith('2001:db8');
}
function isBlockedAddress(ip) { const f = net.isIP(String(ip || '')); return f === 4 ? v4Blocked(ip) : f === 6 ? v6Blocked(ip) : true; }

function checkUrl(raw) {
  let u; try { u = new URL(String(raw).trim()); } catch (_) { return { ok: false, reason: 'INVALID_URL' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'SCHEME_NOT_ALLOWED' };
  if (u.username || u.password) return { ok: false, reason: 'USERINFO_NOT_ALLOWED' };
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  if (!['80', '443'].includes(port)) return { ok: false, reason: 'PORT_NOT_ALLOWED' };
  const h = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (net.isIP(h)) return isBlockedAddress(h) ? { ok: false, reason: 'PRIVATE_ADDRESS' } : { ok: true, url: u, host: h, ip: h };
  if (!h.includes('.') || /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|arpa)$/.test(h)) return { ok: false, reason: 'BLOCKED_HOSTNAME' };
  return { ok: true, url: u, host: h, ip: null };
}

const lookupAll = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

/** one guarded GET; conditional headers allowed (If-None-Match / If-Modified-Since). 304 → { ok, notModified } */
async function safeGet(raw, o = {}) {
  const t0 = Date.now();
  const timeoutMs = o.timeoutMs || 10000, maxBytes = o.maxBytes || 2 * 1024 * 1024, maxRedirects = o.maxRedirects == null ? 3 : o.maxRedirects;
  const look = o.lookupAll || lookupAll, transport = o.transport || { http, https };
  let url = String(raw); const redirects = [];
  const fail = (kind, error, extra = {}) => ({ ok: false, kind, error, status: extra.status || null, finalUrl: url, redirects, ms: Date.now() - t0, headers: extra.headers || {} });
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const c = checkUrl(url);
    if (!c.ok) return fail('BLOCKED', c.reason);
    let address = c.ip, family = c.ip ? net.isIP(c.ip) : 0;
    if (!address) {
      let a; try { a = await look(c.host); } catch (e) { return fail('DNS', String(e.code || e.message)); }
      if (!Array.isArray(a) || !a.length) return fail('DNS', 'DNS_EMPTY');
      if (a.some((x) => isBlockedAddress(x.address))) return fail('BLOCKED', 'PRIVATE_ADDRESS');
      address = a[0].address; family = a[0].family || net.isIP(address);
    }
    const headers = { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/rdf+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.1', 'Accept-Encoding': 'identity', Connection: 'close' };
    if (o.etag) headers['If-None-Match'] = String(o.etag).slice(0, 200);
    if (o.lastModified) headers['If-Modified-Since'] = String(o.lastModified).slice(0, 100);
    const r = await once(c.url, { address, family, transport, headers, timeoutMs: Math.max(1000, timeoutMs - (Date.now() - t0)), maxBytes });
    if (r.error) return fail(r.kind, r.error, r);
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      if (!r.location) return fail('REDIRECT', 'redirect without Location', r);
      try { url = new URL(r.location, c.url).toString(); } catch (_) { return fail('REDIRECT', 'bad Location', r); }
      redirects.push({ status: r.status, to: url });
      continue;
    }
    const h = { etag: r.headers.etag || null, lastModified: r.headers['last-modified'] || null, contentType: r.headers['content-type'] || null };
    if (r.status === 304) return { ok: true, notModified: true, status: 304, finalUrl: url, redirects, ms: Date.now() - t0, headers: h };
    if (r.truncated) return fail('TOO_BIG', `body over ${maxBytes} bytes`, { status: r.status, headers: h });
    if (r.status < 200 || r.status >= 300) return fail('HTTP', `HTTP ${r.status}`, { status: r.status, headers: h });
    return { ok: true, notModified: false, status: r.status, finalUrl: url, redirects, ms: Date.now() - t0, headers: h, text: r.body.toString('utf8') };
  }
  return fail('REDIRECT', `more than ${maxRedirects} redirects`);
}
function once(u, { address, family, transport, headers, timeoutMs, maxBytes }) {
  return new Promise((resolve) => {
    let done = false; const fin = (v) => { if (!done) { done = true; resolve(v); } };
    const mod = u.protocol === 'https:' ? transport.https : transport.http;
    const req = mod.request({ protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, method: 'GET',
      servername: u.hostname, rejectUnauthorized: true, minVersion: 'TLSv1.2', agent: false, headers,
      lookup: (_h, opt, cb) => (opt && opt.all ? cb(null, [{ address, family }]) : cb(null, address, family)) }, (res) => {
      const status = res.statusCode;
      if ([301, 302, 303, 307, 308].includes(status) || status === 304) { res.resume(); return fin({ status, location: res.headers.location, headers: res.headers }); }
      const chunks = []; let size = 0, truncated = false;
      res.on('data', (d) => { size += d.length; if (size > maxBytes) { truncated = true; res.destroy(); return; } chunks.push(d); });
      res.on('close', () => fin({ status, headers: res.headers, body: Buffer.concat(chunks), truncated }));
      res.on('error', () => fin({ status, headers: res.headers, body: Buffer.concat(chunks), truncated: true }));
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); fin({ error: `timeout after ${timeoutMs} ms`, kind: 'TIMEOUT' }); });
    req.on('error', (e) => fin({ error: String(e.code || e.message).slice(0, 80), kind: 'NETWORK' }));
    req.end();
  });
}

/* ---------- parse ---------- */
function decode(s) {
  return String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
}
function strip(s) { return decode(String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(); }
function pick(b, tag) { const m = b.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i')); return m ? m[1] : null; }
/** dates: RFC 822 (RSS), ISO 8601 (Atom / dc:date). A date without a zone is read as IST (Indian feeds). */
function parseDate(s) {
  const x = strip(s); if (!x) return null;
  let t = Date.parse(x);
  if (Number.isFinite(t) && !/(z|[+-]\d{2}:?\d{2}|gmt|ut|[a-z]{3,4}t?)\s*$/i.test(x)) t = Date.parse(/T/.test(x) ? x + '+05:30' : x + ' +0530');
  return Number.isFinite(t) ? t : null;
}
function parseFeed(xml) {
  const s = String(xml || '');
  if (/<!ENTITY/i.test(s)) return { ok: false, kind: null, error: 'XML ENTITY declarations refused', items: [] };
  const kind = /<rss\b/i.test(s) ? 'RSS' : /<rdf:RDF\b/i.test(s) ? 'RDF' : /<feed\b[^>]*xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/i.test(s) || /<feed\b/i.test(s) ? 'ATOM' : null;
  if (!kind) return { ok: false, kind: null, error: 'not RSS / Atom / RDF', items: [] };
  const blocks = s.match(kind === 'ATOM' ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi) || [];
  const items = blocks.map((b) => {
    let link = pick(b, 'link');
    if (!link || !strip(link)) { const lm = b.match(/<link\b[^>]*href="([^"]+)"/i); link = lm ? lm[1] : null; }
    if (!link) { const ra = b.match(/rdf:about="([^"]+)"/i); link = ra ? ra[1] : null; }
    const raw = pick(b, 'pubDate') || pick(b, 'published') || pick(b, 'updated') || pick(b, 'dc:date');
    return { title: strip(pick(b, 'title')), link: link ? decode(strip(link)) : null, guid: strip(pick(b, 'guid') || pick(b, 'id') || '') || null,
      description: strip(pick(b, 'description') || pick(b, 'summary') || pick(b, 'content') || '').slice(0, 600), t: raw ? parseDate(raw) : null };
  });
  const title = strip(pick(s.replace(/<(item|entry)\b[\s\S]*?<\/\1>/gi, ''), 'title')) || null;
  return { ok: true, kind, title, items };
}
function itemKey(it) {
  if (it.guid) return 'g:' + it.guid.slice(0, 300);
  if (it.link) return 'l:' + it.link.slice(0, 300);
  return 'h:' + crypto.createHash('sha1').update(`${it.title}|${it.t || ''}`).digest('hex');
}

/* ---------- verify ---------- */
const IST = 330 * 60e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
/** a trading session (09:15–15:30 IST, weekday, not a holiday) lies between a and b */
function tradingBetween(a, b, isHoliday) {
  for (let d = Date.parse(istDay(a) + 'T00:00:00Z'); d <= Date.parse(istDay(b) + 'T00:00:00Z'); d += 86400e3) {
    const day = new Date(d).toISOString().slice(0, 10), wd = new Date(d).getUTCDay();
    if (wd === 0 || wd === 6 || (isHoliday && isHoliday(day))) continue;
    const open = Date.parse(`${day}T09:15:00+05:30`), close = Date.parse(`${day}T15:30:00+05:30`);
    if (close > a && open < b) return true;
  }
  return false;
}
function verifyFrom(fetchRes, { now = Date.now(), matcher = null, isHoliday = null } = {}) {
  const reasons = [], warn = [];
  const out = { status: 'FAILED', reasons, checkedAt: new Date(now).toISOString(), http: fetchRes.status || null, ms: fetchRes.ms ?? null,
    finalUrl: fetchRes.finalUrl || null, redirects: (fetchRes.redirects || []).length, etag: !!(fetchRes.headers && fetchRes.headers.etag), lastModified: !!(fetchRes.headers && fetchRes.headers.lastModified),
    kind: null, title: null, items: 0, noDate: 0, newestAt: null, ageH: null, dupPct: null, fnoMatched: null, fnoExamples: [] };
  if (!fetchRes.ok) { reasons.push(`${fetchRes.kind || 'FETCH'}: ${fetchRes.error}`); return out; }
  if (fetchRes.notModified) { out.status = 'VERIFIED'; reasons.push('304 Not Modified (unchanged since last check)'); return out; }
  const p = parseFeed(fetchRes.text);
  out.kind = p.kind; out.title = p.title;
  if (!p.ok) { reasons.push(`PARSE: ${p.error}`); return out; }
  const its = p.items.filter((i) => i.title);
  out.items = its.length;
  if (!its.length) { reasons.push('NO_ITEMS: the feed has no item with a title'); return out; }
  const noLink = its.filter((i) => !i.link).length; if (noLink) warn.push(`NO_LINK: ${noLink} item(s) without a link`);
  out.noDate = its.filter((i) => !isNum(i.t)).length; if (out.noDate) warn.push(`NO_DATE: ${out.noDate} of ${its.length} item(s) without a date (received time will be used)`);
  const dated = its.filter((i) => isNum(i.t) && i.t <= now + 10 * 60e3);
  if (dated.length) {
    const newest = Math.max(...dated.map((i) => i.t));
    out.newestAt = new Date(newest).toISOString(); out.ageH = Math.round(((now - newest) / 3600e3) * 10) / 10;
    if (now - newest > 24 * 3600e3 && tradingBetween(newest + 24 * 3600e3, now, isHoliday)) warn.push(`STALE: newest item ${out.ageH} h old (> 24 h with a trading session since)`);
  }
  if (its.some((i) => isNum(i.t) && i.t > now + 10 * 60e3)) warn.push('FUTURE_DATE: item(s) dated in the future');
  const keys = its.map((i) => i.guid || i.link || i.title);
  out.dupPct = Math.round((1 - new Set(keys).size / keys.length) * 1000) / 10;
  if (out.dupPct > 20) warn.push(`DUPLICATES: ${out.dupPct} % repeat a guid/link`);
  if (matcher) {
    const last = [...its].sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 50);
    const hits = last.map((i) => ({ i, syms: matcher(i) })).filter((x) => x.syms.length);
    out.fnoMatched = hits.length;
    out.fnoSymbols = new Set(hits.flatMap((x) => x.syms)).size;
    out.fnoExamples = hits.slice(0, 3).map((x) => ({ symbols: x.syms, title: x.i.title.slice(0, 140) }));
    if (!hits.length) warn.push('NO_FNO_MATCH: none of the latest 50 items names an F&O stock');
  }
  reasons.push(...warn);
  out.status = warn.length ? 'WARN' : 'VERIFIED';
  return out;
}

/** item → news rows (one per matched symbol) for data/oneside-store/news/<date>.jsonl */
function toNews(it, syms, { feedName, receivedAt }) {
  const tPub = isNum(it.t) && it.t <= receivedAt + 10 * 60e3 ? it.t : null;
  const t = tPub ?? receivedAt;
  return syms.map((sym) => ({ sym, t, receivedAt, tSource: tPub === null ? 'received' : 'published', lateFeed: tPub !== null && receivedAt - tPub > 15 * 60e3,
    title: String(it.title).slice(0, 300), source: feedName, url: it.link || null, key: itemKey(it) }));
}

const MACRO_HOSTS = /(^|\.)(federalreserve\.gov|ecb\.europa\.eu|bankofengland\.co\.uk|boj\.or\.jp|bea\.gov|bls\.gov|eia\.gov|imf\.org|worldbank\.org|treasury\.gov|rbi\.org\.in|bis\.org|snb\.ch|bankofcanada\.ca|rba\.gov\.au|census\.gov|ons\.gov\.uk|opec\.org|iea\.org)$/i;
const NSE_CATEGORY = /એક્સચેન્જ જાહેરાતો/;
const hostOf = (u) => { try { return new URL(u).hostname; } catch (_) { return ''; } };
/** ORDER-1410 #3: enabled/macro from a verify result. NSE announcements always on; AMFI only with an F&O match;
 *  macro hosts on (sym MARKET, no stock match needed); others need VERIFIED or STALE-only WARN AND fnoMatched >= 1. */
function decideEnable(feed, v) {
  const host = hostOf(feed.url);
  if (v.status === 'FAILED') return { enabled: false, macro: false, why: 'FAILED' };
  if (NSE_CATEGORY.test(feed.category || '')) return { enabled: true, macro: false, why: 'NSE exchange announcements (always on)' };
  const warnOk = (v.reasons || []).every((r) => /^(STALE|NO_FNO_MATCH)/.test(r));
  if (MACRO_HOSTS.test(host) && warnOk) return { enabled: true, macro: true, why: 'macro feed (sym MARKET)' };
  const matched = (v.fnoMatched || 0) >= 1;
  if (/(^|\.)amfiindia\.com$/i.test(host) && !matched) return { enabled: false, macro: false, why: 'AMFI (mutual-fund data) without F&O match' };
  // ORDER-1635 #2 (owner-approved): non-Indian feeds need >= 2 distinct F&O symbols in the latest 50 items.
  const indian = /(^|\.)in$/i.test(host) || /india/i.test(host) || /^ભારત/.test(feed.category || '');
  if (warnOk && matched && !indian) {
    const syms = v.fnoSymbols == null ? v.fnoMatched : v.fnoSymbols;
    if (syms < 2) return { enabled: false, macro: false, why: `non-Indian feed: ${syms} F&O symbol (need >= 2)` };
  }
  if (warnOk && matched) return { enabled: true, macro: false, why: `F&O match ${v.fnoMatched}` };
  return { enabled: false, macro: false, why: matched ? 'WARN beyond STALE' : 'no F&O match' };
}

module.exports = { hostOf, decideEnable, MACRO_HOSTS, checkUrl, isBlockedAddress, safeGet, parseFeed, parseDate, itemKey, verifyFrom, toNews, tradingBetween, strip, decode };
