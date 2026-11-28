'use strict';
/**
 * source-links/net-guard.js — SSRF guard: is this URL / resolved address allowed to be fetched?
 *
 * Rules (fail-closed):
 *  - scheme https (http only when opts.allowHttp), no userinfo, port 443 (or 80 for http)
 *  - every resolved address must be PUBLIC unicast: blocks loopback, private (RFC1918), CGNAT, link-local
 *    (incl. 169.254.169.254 cloud metadata), 0/8, benchmarking, multicast, reserved, broadcast,
 *    IPv6 ::1, ::, fc00::/7, fe80::/10, ff00::/8, IPv4-mapped/compatible/NAT64/6to4 forms of blocked IPv4,
 *    documentation ranges.
 *  - IP literals in any encoding (decimal 2130706433, octal 0177.0.0.1, hex 0x7f.1) are normalised by the
 *    WHATWG URL parser first, then checked like any other address.
 *  - hostnames like "localhost", "*.localhost", "*.local", "*.internal", "metadata.google.internal" are refused
 *    before DNS.
 * DNS rebinding: safe-fetch resolves ONCE, checks every address, then connects to that exact checked
 * address (custom lookup) — a second, different DNS answer can never be used.
 */
const net = require('net');

function v4ToInt(ip) { return ip.split('.').reduce((a, o) => (a << 8 >>> 0) + Number(o), 0) >>> 0; }
const V4_BLOCK = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4], ['255.255.255.255', 32],
].map(([b, m]) => [v4ToInt(b), m]);

function v4Blocked(ip) {
  const n = v4ToInt(ip);
  return V4_BLOCK.some(([b, m]) => (m === 0 ? true : ((n >>> (32 - m)) === (b >>> (32 - m)))));
}

/* expand an IPv6 string to 8 hextets (handles ::, embedded IPv4) */
function v6Hextets(ip) {
  let s = ip.toLowerCase().replace(/%.*$/, '');
  const v4m = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4m) { const n = v4ToInt(v4m[1]); s = s.slice(0, -v4m[1].length) + ((n >>> 16).toString(16)) + ':' + ((n & 0xffff).toString(16)); }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [], t = tail != null ? (tail ? tail.split(':') : []) : null;
  const parts = t == null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  return parts.map((x) => parseInt(x || '0', 16));
}

function v6Blocked(ip) {
  const x = v6Hextets(ip);
  if (x.length !== 8 || x.some((n) => !Number.isFinite(n))) return true;
  const allZero = (from, to) => x.slice(from, to).every((n) => n === 0);
  if (allZero(0, 8)) return true;                                   // ::
  if (allZero(0, 7) && x[7] === 1) return true;                    // ::1
  if ((x[0] & 0xfe00) === 0xfc00) return true;                     // fc00::/7 unique-local
  if ((x[0] & 0xffc0) === 0xfe80) return true;                     // fe80::/10 link-local
  if ((x[0] & 0xffc0) === 0xfec0) return true;                     // fec0::/10 site-local (deprecated)
  if ((x[0] & 0xff00) === 0xff00) return true;                     // multicast
  if (x[0] === 0x2001 && x[1] === 0x0db8) return true;             // documentation
  if (x[0] === 0x0100 && allZero(1, 4)) return true;               // 100::/64 discard
  const embedded = (hi, lo) => [hi >>> 8, hi & 255, lo >>> 8, lo & 255].join('.');
  if (allZero(0, 5) && x[5] === 0xffff) return v4Blocked(embedded(x[6], x[7]));     // ::ffff:a.b.c.d mapped
  if (allZero(0, 6)) return v4Blocked(embedded(x[6], x[7]));                          // ::a.b.c.d compatible
  if (x[0] === 0x0064 && x[1] === 0xff9b) return v4Blocked(embedded(x[6], x[7]));    // 64:ff9b::/96 NAT64
  if (x[0] === 0x2002) return v4Blocked(embedded(x[1], x[2]));                        // 6to4
  if (x[0] === 0x2001 && x[1] === 0x0000) return true;                                // Teredo (embeds obfuscated v4)
  return false;
}

/** true when the textual address is NOT a public unicast address */
function isBlockedAddress(ip) {
  const fam = net.isIP(String(ip || ''));
  if (fam === 4) return v4Blocked(ip);
  if (fam === 6) return v6Blocked(ip);
  return true;   // not an IP at all → refuse
}

const BLOCKED_HOSTNAME = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|arpa)$|^metadata(\.|$)|^instance-data(\.|$)/i;

/** static URL check before DNS. Returns { ok, reason, url } */
function checkUrl(raw, opts = {}) {
  let u; try { u = new URL(String(raw)); } catch (_) { return { ok: false, reason: 'INVALID_URL' }; }
  if (u.protocol !== 'https:' && !(opts.allowHttp && u.protocol === 'http:')) return { ok: false, reason: 'SCHEME_NOT_ALLOWED' };
  if (u.username || u.password) return { ok: false, reason: 'USERINFO_NOT_ALLOWED' };
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  if (!((u.protocol === 'https:' && port === '443') || (u.protocol === 'http:' && port === '80'))) return { ok: false, reason: 'PORT_NOT_ALLOWED' };
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host.endsWith('.')) { /* trailing dot → normalise */ }
  const h = host.replace(/\.$/, '');
  if (net.isIP(h)) return isBlockedAddress(h) ? { ok: false, reason: 'PRIVATE_ADDRESS' } : { ok: true, url: u, host: h, ipLiteral: true };
  if (BLOCKED_HOSTNAME.test(h) || !h.includes('.')) return { ok: false, reason: 'BLOCKED_HOSTNAME' };
  return { ok: true, url: u, host: h, ipLiteral: false };
}

/** resolve via an injectable lookup (dns.promises.lookup-like, all:true) and check EVERY address */
async function resolveChecked(host, lookupAll) {
  let addrs;
  try { addrs = await lookupAll(host); } catch (e) { return { ok: false, reason: 'DNS_FAILED', detail: String(e.code || e.message).slice(0, 60) }; }
  if (!Array.isArray(addrs) || !addrs.length) return { ok: false, reason: 'DNS_EMPTY' };
  const bad = addrs.filter((a) => isBlockedAddress(a.address));
  if (bad.length) return { ok: false, reason: 'PRIVATE_ADDRESS', detail: 'resolved to a non-public address' };
  return { ok: true, address: addrs[0].address, family: addrs[0].family || net.isIP(addrs[0].address) };
}

module.exports = { isBlockedAddress, checkUrl, resolveChecked, v6Hextets };
