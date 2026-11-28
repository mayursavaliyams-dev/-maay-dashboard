'use strict';
/**
 * news-details — the FULL text behind a headline (owner, 03-10-2026: "news always full details ma j
 * collection karvi"). The News Panel keeps the headline and the feed's summary; this reads the rest:
 *
 *   NSE / exchange filing  → the attached PDF, its text read with Mozilla pdf.js (vendor/pdfjs, Apache-2.0,
 *                            no install needed). Tested on 7 filing PDFs of 03-10-2026: all 7 had text
 *                            (1,253 – 6,578 characters from the first pages). A scanned PDF has no text
 *                            layer — that is SAID ("scanned — open the PDF"), never guessed.
 *   newspaper article      → the article page; the body is taken from the page's own schema.org
 *                            `articleBody` when present, else from its paragraphs. A paywalled story
 *                            gives only what the site shows without a login — marked "partial".
 *
 * Kept on the owner's PC only (data/news-panel/details/DAY.jsonl), for his own reading. Read only;
 * one page at a time with a pause between, newest F&O items first.
 */
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const MAX_CHARS = 20000;

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&rsquo;|&lsquo;/g, "'").replace(/&rdquo;|&ldquo;/g, '"').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—').replace(/&hellip;/g, '…').replace(/&rupee;/g, '₹');
const clean = (s) => decode(String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/[ \t\r\f\v]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

/** the article body of a news page: schema.org articleBody first, else the page's real paragraphs */
function articleText(html) {
  const h = String(html || '');
  let best = '';
  for (const m of h.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let j; try { j = JSON.parse(m[1].trim()); } catch (_) { continue; }
    const walk = (o) => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) return o.forEach(walk); if (typeof o.articleBody === 'string' && o.articleBody.length > best.length) best = o.articleBody; for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v); };
    walk(j);
  }
  best = clean(best);
  if (best.length >= 300) return { text: best.slice(0, MAX_CHARS), how: 'articleBody' };
  /* paragraphs: only real sentences (≥ 60 characters), and not the site's menus / footers */
  const body = (/<article[\s\S]*?<\/article>/i.exec(h) || [h])[0];
  const code = /[{};]|=>|innerHTML|appendChild|function\s*\(|\bvar\s+\w+\s*=|document\./;   // page script that sits inside a <p>
  const paras = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => clean(m[1])).filter((t) => t.length >= 60 && !code.test(t) && !/cookie|subscribe to|all rights reserved|download the app|follow us on/i.test(t));
  const seen = new Set(); const out = [];
  for (const p of paras) { if (seen.has(p)) continue; seen.add(p); out.push(p); }
  const text = out.join('\n\n');
  return { text: text.slice(0, MAX_CHARS), how: text ? 'paragraphs' : 'none' };
}

/* pdf.js, vendored (no npm install on the owner's PC); loaded on first use */
let _pdf = null;
function pdfjs() {
  if (_pdf) return _pdf;
  const dir = path.join(__dirname, 'vendor', 'pdfjs');
  /* pdf.js warns once that it cannot draw pages without the 'canvas' package — only text is read here */
  const w = console.warn, l = console.log; console.warn = () => {}; console.log = () => {};
  let lib; try { lib = require(path.join(dir, 'pdf.js')); } finally { console.warn = w; console.log = l; }
  lib.GlobalWorkerOptions.workerSrc = path.join(dir, 'pdf.worker.js');
  _pdf = lib; return lib;
}
/** the text of a PDF (first `maxPages` pages), line breaks kept where the page's lines change */
async function pdfText(buf, { maxPages = 6 } = {}) {
  const lib = pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(buf), disableFontFace: true, isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  let out = '';
  try {
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      const pg = await doc.getPage(p); const c = await pg.getTextContent(); let lastY = null;
      for (const it of c.items) {
        if (!it.str || !it.str.trim()) { if (out && !/\s$/.test(out)) out += ' '; continue; }       // a space item is a space, not a line
        const y = it.transform ? it.transform[5] : null, fh = Math.abs((it.transform && it.transform[3]) || it.height || 10);
        if (lastY !== null && y !== null && Math.abs(y - lastY) > Math.max(2, fh * 0.6)) out += '\n'; else if (out && !/\s$/.test(out)) out += ' ';
        out += it.str; lastY = y;
      }
      out += '\n\n';
      if (out.length > MAX_CHARS) break;
    }
  } finally { try { await doc.destroy(); } catch (_) {} }
  let text = out.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  /* an OCR'd scan often puts every word on its own "line": very short lines are joined back into sentences */
  const lines = text.split('\n').filter((l) => l.trim());
  if (lines.length > 20 && lines.reduce((a, l) => a + l.trim().length, 0) / lines.length < 12) text = text.replace(/\s*\n\s*/g, ' ');
  return { text: text.slice(0, MAX_CHARS), pages: doc.numPages };
}

/** an NSE XBRL filing (…/corporate/xbrl/….xml): the company's own filled-in form, read as "Label: value" lines.
    Empty, zero, "false" and the form's internal domain markers are left out. (03-10-2026: 4 NSE items
    were XBRL and had come back "no article text found".) */
function xbrlText(xml) {
  const out = [], seen = new Set();
  const label = (n) => n.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  for (const m of String(xml || '').matchAll(/<([a-z][\w-]*):(\w+)\b[^>]*>([^<]+)<\/\1:\2>/g)) {
    if (/^(xbrli|link|xbrldi|xl|xlink)$/.test(m[1])) continue;
    const v = decode(m[3]).replace(/[ \t\r]+/g, ' ').trim();
    if (!v || /^(0|0\.0+|false|NA|N\.A\.|Nil|-)$/i.test(v) || /Domain\d*$/.test(v) || /Domain$/.test(m[2])) continue;
    const line = `${label(m[2])}: ${v}`; if (seen.has(line)) continue; seen.add(line); out.push(line);
  }
  return out.join('\n').slice(0, MAX_CHARS);
}
/** a regulator page that shows its document inside a viewer (SEBI: <iframe src="…/web/?file=https://…/x.pdf">) */
function embeddedPdf(html, base) {
  const h = String(html || '');
  const m = /<(?:iframe|embed|object)[^>]+(?:src|data)=["']([^"']+)["']/i.exec(h); let u = null;
  if (m) { const f = /[?&]file=([^&'"]+\.pdf)/i.exec(m[1]); u = f ? decodeURIComponent(f[1]) : /\.pdf(\?|$)/i.test(m[1]) ? m[1] : null; }
  if (!u) { const a = /href=["']([^"']*sebi_data\/attachdocs\/[^"']+\.pdf)["']/i.exec(h); u = a ? a[1] : null; }
  if (!u) return null;
  try { return new URL(u, base).href; } catch (_) { return null; }
}

/** fetch + read one item's full text: { status: 'ok'|'partial'|'scanned'|'failed', text, how, chars } */
async function readDetails(item, { fetch: fetchFn = (u, o) => fetch(u, o) } = {}) {
  const url = item.link; if (!url) return { status: 'failed', error: 'no link' };
  const isPdf = /\.pdf(\?|$)/i.test(url), isXbrl = /\/xbrl\/[^?]+\.xml(\?|$)/i.test(url);
  const r = await fetchFn(url, { headers: { 'User-Agent': UA, Accept: isPdf ? 'application/pdf,*/*' : 'text/html,application/xhtml+xml,*/*', ...(/nseindia\.com/i.test(url) ? { Referer: 'https://www.nseindia.com/' } : {}) }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (!r.ok) return { status: 'failed', error: `HTTP ${r.status}` };
  const type = String((r.headers && r.headers.get && r.headers.get('content-type')) || '');
  if (isPdf || /pdf/i.test(type)) {
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 25e6) return { status: 'failed', error: `PDF too large (${Math.round(buf.length / 1e6)} MB) — open the link` };
    const { text, pages } = await pdfText(buf);
    if (text.replace(/\s/g, '').length < 40) return { status: 'scanned', text: '', how: 'pdf', pages, note: 'scanned PDF (no text layer) — open the PDF' };
    return { status: 'ok', text, how: 'pdf', pages, chars: text.length };
  }
  if (isXbrl || /<xbrli:xbrl/i.test(type)) {
    const text = xbrlText(await r.text());
    return text ? { status: 'ok', text, how: 'xbrl', chars: text.length } : { status: 'failed', error: 'XBRL form had no filled-in text' };
  }
  const html = await r.text();
  const a = articleText(html);
  /* the page only frames a PDF (SEBI orders / circulars / press releases): read that PDF */
  const pdfUrl = a.text.length < 300 ? embeddedPdf(html, url) : null;
  if (pdfUrl) {
    try {
      const p = await fetchFn(pdfUrl, { headers: { 'User-Agent': UA, Accept: 'application/pdf,*/*', Referer: url }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (!p.ok) return { status: 'failed', error: `embedded PDF: HTTP ${p.status}` };
      const buf = Buffer.from(await p.arrayBuffer());
      if (buf.length > 25e6) return { status: 'failed', error: `embedded PDF too large (${Math.round(buf.length / 1e6)} MB) — open the link` };
      const { text, pages } = await pdfText(buf);
      if (text.replace(/\s/g, '').length < 40) return { status: 'scanned', text: '', how: 'pdf (embedded)', pages, note: 'scanned PDF (no text layer) — open the PDF' };
      return { status: 'ok', text, how: 'pdf (embedded)', pages, chars: text.length, pdf: pdfUrl };
    } catch (e) { return { status: 'failed', error: `embedded PDF: ${String(e.message || e).slice(0, 120)}` }; }
  }
  if (!a.text) return { status: 'failed', error: 'no article text found on the page' };
  const paywall = /subscribe to read|premium story|exclusive for subscribers|this is a premium|ET Prime|to continue reading/i.test(html) && a.text.length < 1500;
  return { status: paywall ? 'partial' : 'ok', text: a.text, how: a.how, chars: a.text.length, ...(paywall ? { note: 'paywalled — only the part shown without a login' } : {}) };
}

module.exports = { articleText, pdfText, xbrlText, embeddedPdf, readDetails, clean, MAX_CHARS };
