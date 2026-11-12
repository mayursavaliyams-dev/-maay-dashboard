'use strict';
/**
 * source-links/safe-fetch.js — one guarded GET.
 *  - net-guard URL check → DNS resolved ONCE → every address must be public → the socket connects to THAT
 *    address (custom `lookup`), TLS SNI/cert = the hostname, rejectUnauthorized true, TLS >= 1.2
 *  - redirects followed MANUALLY (max 5); every hop re-checked from scratch (scheme, port, host, DNS)
 *  - no cookies, no Authorization, no Referer, no internal headers; a fixed honest User-Agent
 *  - total timeout, response-size cap (aborts the stream), content-type allowlist
 *  - never executes anything; returns bytes + headers for the extractor
 * Result: { ok, status, finalUrl, redirects:[{status,to}], contentType, bytes(Buffer|null), size, truncated,
 *           headers:{date,last-modified,retry-after,content-type}, error, errorKind, ms }
 */
const https = require('https');
const http = require('http');
const dns = require('dns');
const guard = require('./net-guard');

const UA = 'DP545-ReadOnlyResearch/0.1 (+owner research; no login; respects robots.txt)';
const ALLOWED_TYPES = /^(text\/html|application\/xhtml\+xml|text\/plain|application\/pdf|application\/json|application\/(rss|atom)\+xml|application\/xml|text\/xml)\b/i;

const defaultLookupAll = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

async function safeGet(rawUrl, opts = {}) {
  const t0 = Date.now();
  const maxBytes = opts.maxBytes || 4 * 1024 * 1024;
  const timeoutMs = opts.timeoutMs || 20000;
  const maxRedirects = opts.maxRedirects == null ? 5 : opts.maxRedirects;
  const lookupAll = opts.lookupAll || defaultLookupAll;
  const transport = opts.transport || { https, http };
  const redirects = [];
  let url = String(rawUrl);
  const fail = (errorKind, error, extra = {}) => ({ ok: false, status: extra.status || null, finalUrl: url, redirects, contentType: extra.contentType || null,
    bytes: null, size: 0, truncated: false, headers: extra.headers || {}, error, errorKind, ms: Date.now() - t0 });

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const c = guard.checkUrl(url, { allowHttp: !!opts.allowHttp });
    if (!c.ok) return fail('BLOCKED_BY_GUARD', c.reason);
    let address, family;
    if (c.ipLiteral) { address = c.host; family = require('net').isIP(c.host); }
    else {
      const r = await guard.resolveChecked(c.host, lookupAll);
      if (!r.ok) return fail(r.reason === 'PRIVATE_ADDRESS' ? 'BLOCKED_BY_GUARD' : 'DNS', r.reason);
      address = r.address; family = r.family;
    }
    const res = await once(c.url, { address, family, transport, timeoutMs: Math.max(1000, timeoutMs - (Date.now() - t0)), maxBytes });
    if (res.error) return fail(res.errorKind, res.error, res);
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.location;
      if (!loc) return fail('BAD_REDIRECT', 'redirect without Location', res);
      let next; try { next = new URL(loc, c.url).toString(); } catch (_) { return fail('BAD_REDIRECT', 'unparseable Location', res); }
      redirects.push({ status: res.status, to: next });
      url = next;
      continue;
    }
    const ct = String(res.headers['content-type'] || '');
    const okType = ALLOWED_TYPES.test(ct);
    return { ok: res.status >= 200 && res.status < 300 && okType, status: res.status, finalUrl: url, redirects, contentType: ct || null,
      bytes: okType ? res.bytes : null, size: res.size, truncated: res.truncated, headers: pick(res.headers),
      error: okType ? null : (ct ? 'CONTENT_TYPE_NOT_ALLOWED' : 'NO_CONTENT_TYPE'), errorKind: okType ? null : 'CONTENT_TYPE', ms: Date.now() - t0 };
  }
  return fail('TOO_MANY_REDIRECTS', 'more than ' + maxRedirects + ' redirects');
}

function pick(h) {
  const o = {};
  for (const k of ['date', 'last-modified', 'retry-after', 'content-type', 'content-length', 'etag']) if (h[k] != null) o[k] = String(h[k]).slice(0, 200);
  return o;
}

function once(u, { address, family, transport, timeoutMs, maxBytes }) {
  return new Promise((resolve) => {
    const mod = u.protocol === 'https:' ? transport.https : transport.http;
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const req = mod.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, method: 'GET',
      servername: u.hostname,                       // TLS SNI + certificate check against the NAME
      rejectUnauthorized: true, minVersion: 'TLSv1.2',
      lookup: (_h, _o, cb) => { if (_o && _o.all) cb(null, [{ address, family }]); else cb(null, address, family); },  // pinned: no second DNS answer
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.8,*/*;q=0.1', 'Accept-Encoding': 'identity', Connection: 'close' },
      agent: false,
    }, (res) => {
      const status = res.statusCode;
      if ([301, 302, 303, 307, 308].includes(status)) { res.resume(); return finish({ status, location: res.headers.location, headers: res.headers }); }
      const chunks = []; let size = 0, truncated = false;
      res.on('data', (d) => {
        size += d.length;
        if (size > maxBytes) { truncated = true; res.destroy(); return; }
        chunks.push(d);
      });
      res.on('close', () => finish({ status, headers: res.headers, bytes: Buffer.concat(chunks), size, truncated }));
      res.on('error', () => finish({ status, headers: res.headers, bytes: Buffer.concat(chunks), size, truncated: true }));
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); finish({ error: 'timeout after ' + timeoutMs + 'ms', errorKind: 'TIMEOUT' }); });
    req.on('error', (e) => finish({ error: String(e.code || e.message).slice(0, 80), errorKind: /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(String(e.code || e.message)) ? 'TLS' : 'NETWORK' }));
    req.end();
  });
}

module.exports = { safeGet, UA, ALLOWED_TYPES };
