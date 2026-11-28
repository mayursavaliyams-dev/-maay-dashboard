// source-links/pdfjs-worker.mjs — runs INSIDE a worker_thread (memory-limited, terminated on timeout, empty env).
// Mozilla pdf.js (pdfjs-dist 6.5.438, pure JS). Text only: no rendering, no fonts, no eval, no XFA, no network.
import { parentPort, workerData } from 'node:worker_threads';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const { bytes, maxPages, maxChars } = workerData;
try {
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,            // CVE-2024-4367: never compile font code with eval/Function
    isOffscreenCanvasSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    stopAtErrors: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  const pages = Math.min(doc.numPages, maxPages);
  let out = '';
  for (let p = 1; p <= pages && out.length < maxChars; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent({ includeMarkedContent: false });
    let line = '';
    for (const it of tc.items) { if (typeof it.str === 'string') { line += it.str; line += it.hasEOL ? '\n' : ' '; } }
    out += line + '\n';
    page.cleanup();
  }
  let info = null;
  try { const m = await doc.getMetadata(); info = { title: m.info && m.info.Title ? String(m.info.Title).slice(0, 200) : null, created: m.info && m.info.CreationDate ? String(m.info.CreationDate).slice(0, 40) : null, modified: m.info && m.info.ModDate ? String(m.info.ModDate).slice(0, 40) : null }; } catch (_) { info = null; }
  await task.destroy();   // pdf.js v6: the loading task owns cleanup
  parentPort.postMessage({ ok: true, text: out.slice(0, maxChars), numPages: doc.numPages, pagesRead: pages, info });
} catch (e) {
  const msg = String(e && (e.name + ': ' + e.message) || e) + ' @ ' + String(e && e.stack || '').split(/\r?\n/).slice(1, 3).join(' | ');
  parentPort.postMessage({ ok: false, kind: /Password/i.test(msg) ? 'PDF_ENCRYPTED' : /Invalid PDF|FormatError|InvalidPDF/i.test(msg) ? 'PDF_INVALID' : 'PDF_PARSER_ERROR', error: msg.slice(0, 400) });
}
