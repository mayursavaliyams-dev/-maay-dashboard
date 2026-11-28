'use strict';
/**
 * source-links/extract.js — bounded, non-executing extraction from fetched bytes.
 * HTML: title, meta description, canonical, publication-time candidates (meta article:published_time /
 *       og:updated_time / itemprop datePublished / JSON-LD datePublished / <time datetime>), visible text
 *       with <script>/<style>/<noscript>/<svg>/<template>/<iframe> removed (scripts are NEVER run).
 *       Access-wall detection: login form, paywall phrases, CAPTCHA / bot-challenge pages.
 * PDF:  no parser is installed in this project (and none is added) → metadata only, review "PDF_TEXT_PENDING".
 * All output strings are capped; text is untrusted DATA.
 */
const MAX_INPUT = 3 * 1024 * 1024;   // bytes looked at, even if the fetch cap is larger
const MAX_TEXT = 20000;

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', rupee: '₹' };
function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ''; }
    return ENT[e.toLowerCase()] ?? m;
  });
}
const clean = (s, n) => decode(String(s || '')).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);

function attr(tag, name) { const m = tag.match(new RegExp('\\b' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i')); return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null; }

function metaTags(html) {
  const out = []; const rx = /<meta\b[^>]{0,2000}>/gi; let m, n = 0;
  while ((m = rx.exec(html)) && n++ < 400) out.push({ key: (attr(m[0], 'property') || attr(m[0], 'name') || attr(m[0], 'itemprop') || '').toLowerCase(), content: attr(m[0], 'content') });
  return out;
}

const DATE_KEYS = ['article:published_time', 'og:published_time', 'datepublished', 'publishdate', 'pubdate', 'publish-date', 'dc.date', 'dc.date.issued', 'article:modified_time', 'og:updated_time', 'datemodified', 'lastmod'];

function htmlExtract(html) {
  const head = html.slice(0, 400000);
  const title = clean((head.match(/<title[^>]*>([\s\S]{0,2000}?)<\/title>/i) || [])[1], 300) || null;
  const metas = metaTags(head);
  const getMeta = (...keys) => { for (const k of keys) { const f = metas.find((x) => x.key === k && x.content); if (f) return f.content; } return null; };
  const description = scrubPII(clean(getMeta('description', 'og:description', 'twitter:description'), 600)) || null;
  const canon = (head.match(/<link\b[^>]*rel\s*=\s*["']?canonical["']?[^>]*>/i) || [])[0];
  const canonical = canon ? (attr(canon, 'href') || null) : null;
  const dates = [];
  for (const k of DATE_KEYS) { const v = getMeta(k); if (v) dates.push({ from: 'meta:' + k, value: clean(v, 60), kind: /modif|updated|lastmod/.test(k) ? 'modified' : 'published' }); }
  const ld = head.match(/"date(Published|Modified|Created)"\s*:\s*"([^"]{6,40})"/g) || [];
  for (const x of ld.slice(0, 4)) { const mm = x.match(/"date(\w+)"\s*:\s*"([^"]+)"/); dates.push({ from: 'json-ld:date' + mm[1], value: clean(mm[2], 60), kind: mm[1] === 'Modified' ? 'modified' : 'published' }); }
  const tm = head.match(/<time\b[^>]*datetime\s*=\s*["']([^"']{6,40})["']/i);
  if (tm) dates.push({ from: 'html:time', value: clean(tm[1], 60), kind: 'published' });
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|object|embed|canvas)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(br|p|div|li|h[1-6]|tr|section|article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]{0,3000}>/g, ' ');
  const text = scrubPII(clean(body, MAX_TEXT));
  const lower = (title + ' ' + text.slice(0, 6000)).toLowerCase();
  let wall = null;
  if (/captcha|cf-challenge|attention required|are you a robot|verify you are human|access denied|request unsuccessful|incapsula|perimeterx|akamai.*reference/.test(lower) || /<div[^>]+id=["']?challenge/i.test(head)) wall = 'BOT_CHALLENGE';
  else if (/<input\b[^>]*type\s*=\s*["']?password/i.test(html.slice(0, 600000)) && text.length < 4000) wall = 'LOGIN_REQUIRED';
  else if (/subscribe to (continue|read)|this (article|story) is for (subscribers|premium)|already a subscriber|unlock this (article|story)|premium (article|content)/.test(lower)) wall = 'PAYWALL';
  return { kind: 'html', title, description, canonical, dates, text, textChars: text.length, wall };
}

function extract(bytes, contentType) {
  const ct = String(contentType || '').toLowerCase();
  const buf = Buffer.isBuffer(bytes) ? bytes.subarray(0, MAX_INPUT) : Buffer.alloc(0);
  if (/application\/pdf/.test(ct) || buf.subarray(0, 5).toString('latin1') === '%PDF-') {
    const head = buf.subarray(0, 4096).toString('latin1');
    const encrypted = /\/Encrypt\b/.test(buf.subarray(0, Math.min(buf.length, 200000)).toString('latin1'));
    return { kind: 'pdf', title: null, description: null, canonical: null, dates: [], text: '', textChars: 0,
      wall: encrypted ? 'PDF_ENCRYPTED' : null, pdfVersion: (head.match(/%PDF-(\d\.\d)/) || [])[1] || null, review: 'PDF_TEXT_PENDING' };
  }
  const s = buf.toString('utf8');
  if (/json/.test(ct)) return { kind: 'json', title: null, description: null, canonical: null, dates: [], text: scrubPII(clean(s, MAX_TEXT)), textChars: Math.min(s.length, MAX_TEXT), wall: null };
  if (/text\/plain/.test(ct)) return { kind: 'text', title: null, description: null, canonical: null, dates: [], text: scrubPII(clean(s, MAX_TEXT)), textChars: Math.min(s.length, MAX_TEXT), wall: null };
  return htmlExtract(s);
}

/** best publication time → ISO (UTC) or null. Never guessed from the URL. */
function publishedIso(dates) {
  for (const kind of ['published', 'modified']) {
    for (const d of dates || []) if (d.kind === kind) { const t = Date.parse(d.value); if (Number.isFinite(t) && t > Date.parse('1995-01-01') && t < Date.now() + 2 * 86400e3) return { iso: new Date(t).toISOString(), kind, from: d.from }; }
  }
  return null;
}

/** personal contact data (analyst e-mails / phone numbers in broker PDFs) is masked before storage or AI.
    Company-level numbers (₹ crore, %, dates, CIN-like ids) are untouched. */
function scrubPII(text) {
  return String(text || '')
    .replace(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}/g, '[EMAIL]')
    .replace(/(?:\+?91[\s-]?)?(?:\(0?\d{2,4}\)[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '[PHONE]')
    .replace(/\+91[\s-]?\d{2,4}[\s-]?\d{6,8}\b/g, '[PHONE]')
    .replace(/\b0\d{2,4}[\s-]\d{6,8}\b/g, '[PHONE]');
}

module.exports = { extract, publishedIso, decode, scrubPII };
