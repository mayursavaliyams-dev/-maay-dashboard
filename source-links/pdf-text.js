'use strict';
/**
 * source-links/pdf-text.js — PDF → text through an EXTERNAL parser in a separate, constrained child process.
 *
 * Engine 'xpdf' = the pdftotext.exe that ships with Git for Windows (measured 2026-11-09: "pdftotext version 4.00",
 * Glyph & Cog 2017 — an OLD parser; known memory-safety CVEs were fixed in later Xpdf/Poppler releases).
 * Hardening (reduces, does not remove, the risk of a crafted PDF):
 *   - execFile (NO shell), fixed argument list, input = our own temp file name (never a URL or page text)
 *   - EMPTY environment except SystemRoot → the child never sees API keys / tokens from process.env
 *   - wall-clock timeout + output cap (maxBuffer) + page limit + input size limit; windowsHide
 *   - temp file written in our own folder and removed right after (this module's own scratch file only)
 * Output is untrusted DATA. Scanned/image-only PDFs give no text → 'PDF_NO_TEXT' (OCR is NOT done).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const DEFAULT_BIN = process.env.SOURCE_LINKS_PDFTOTEXT || 'C:\\Program Files\\Git\\mingw64\\bin\\pdftotext.exe';
const MAX_INPUT = 15 * 1024 * 1024;
const MAX_TEXT = 20000;

function minimalEnv() { const e = {}; if (process.env.SystemRoot) e.SystemRoot = process.env.SystemRoot; return e; }

function version(bin = DEFAULT_BIN) {
  return new Promise((resolve) => {
    execFile(bin, ['-v'], { timeout: 5000, windowsHide: true, env: minimalEnv(), shell: false }, (err, so, se) => {
      const t = String(so || '') + String(se || '');
      const m = t.match(/pdftotext version ([\d.]+)/i);
      resolve(m ? { ok: true, version: m[1], engine: /poppler/i.test(t) ? 'poppler' : 'xpdf', raw: t.split(/\r?\n/)[0] } : { ok: false, error: err ? String(err.code || err.message).slice(0, 60) : 'NO_VERSION' });
    });
  });
}

/** bytes (Buffer of a PDF) → { ok, text, chars, kind, error } */
function pdfToText(bytes, opts = {}) {
  const bin = opts.bin || DEFAULT_BIN;
  const scratch = opts.scratchDir || path.join(__dirname, '..', 'data', 'source-links', 'pdf-scratch');
  return new Promise((resolve) => {
    if (!Buffer.isBuffer(bytes) || bytes.length < 8) return resolve({ ok: false, kind: 'PDF_EMPTY_INPUT', text: '', chars: 0 });
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return resolve({ ok: false, kind: 'NOT_A_PDF', text: '', chars: 0 });
    if (bytes.length > MAX_INPUT) return resolve({ ok: false, kind: 'PDF_TOO_LARGE', text: '', chars: 0 });
    if (opts.truncated) return resolve({ ok: false, kind: 'PDF_TRUNCATED_DOWNLOAD', text: '', chars: 0 });
    fs.mkdirSync(scratch, { recursive: true });
    const f = path.join(scratch, 'in-' + process.pid + '-' + crypto.randomBytes(6).toString('hex') + '.pdf');
    fs.writeFileSync(f, bytes);
    const args = ['-enc', 'UTF-8', '-nopgbrk', '-q', '-f', '1', '-l', String(opts.maxPages || 20), f, '-'];
    execFile(bin, args, { timeout: opts.timeoutMs || 20000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: minimalEnv(), shell: false, encoding: 'buffer' }, (err, so) => {
      try { fs.unlinkSync(f); } catch (_) { /* scratch file of this module only */ }
      if (err && err.killed) return resolve({ ok: false, kind: 'PDF_PARSER_TIMEOUT', text: '', chars: 0 });
      if (err && err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return resolve({ ok: false, kind: 'PDF_OUTPUT_TOO_LARGE', text: '', chars: 0 });
      const raw = Buffer.isBuffer(so) ? so.toString('utf8') : String(so || '');
      if (err && !raw) return resolve({ ok: false, kind: /encrypt|password/i.test(String(err.message)) ? 'PDF_ENCRYPTED' : 'PDF_PARSER_ERROR', error: String(err.code || '').slice(0, 30), text: '', chars: 0 });
      const text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT);
      if (text.replace(/\s/g, '').length < 100) return resolve({ ok: false, kind: 'PDF_NO_TEXT', text: '', chars: 0, note: 'image-only/scanned or empty — OCR not done' });
      resolve({ ok: true, kind: 'PDF_TEXT', text, chars: text.length });
    });
  });
}

/**
 * Engine 'pdfjs' (owner choice 2026-11-09): Mozilla pdf.js 6.5.438, pure JavaScript (no native parser), run in a
 * worker_thread with: EMPTY env, 512 MB heap cap, hard terminate() on timeout (stops even a busy loop),
 * isEvalSupported:false (CVE-2024-4367), no fonts/rendering/XFA/network. Bytes only; never a URL.
 */
function pdfjsToText(bytes, opts = {}) {
  const { Worker } = require('worker_threads');
  return new Promise((resolve) => {
    if (!Buffer.isBuffer(bytes) || bytes.length < 8) return resolve({ ok: false, kind: 'PDF_EMPTY_INPUT', text: '', chars: 0 });
    if (bytes.subarray(0, 1024).toString('latin1').indexOf('%PDF-') < 0) return resolve({ ok: false, kind: 'NOT_A_PDF', text: '', chars: 0 });
    if (bytes.length > MAX_INPUT) return resolve({ ok: false, kind: 'PDF_TOO_LARGE', text: '', chars: 0 });
    if (opts.truncated) return resolve({ ok: false, kind: 'PDF_TRUNCATED_DOWNLOAD', text: '', chars: 0 });
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
    let done = false;
    const w = new Worker(path.join(__dirname, 'pdfjs-worker.mjs'), {
      workerData: { bytes: ab, maxPages: opts.maxPages || 20, maxChars: MAX_TEXT * 2 }, transferList: [ab],
      env: {}, resourceLimits: { maxOldGenerationSizeMb: opts.maxHeapMb || 512, maxYoungGenerationSizeMb: 64 }, stdout: true, stderr: true,
    });
    const finish = (v) => { if (done) return; done = true; clearTimeout(t); w.terminate().catch(() => {}); resolve(v); };
    const t = setTimeout(() => finish({ ok: false, kind: 'PDF_PARSER_TIMEOUT', text: '', chars: 0 }), opts.timeoutMs || 20000);
    w.on('message', (m) => {
      if (!m || !m.ok) return finish({ ok: false, kind: (m && m.kind) || 'PDF_PARSER_ERROR', error: m && m.error, text: '', chars: 0 });
      const text = String(m.text || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT);
      if (text.replace(/\s/g, '').length < 100) return finish({ ok: false, kind: 'PDF_NO_TEXT', text: '', chars: 0, numPages: m.numPages, note: 'image-only/scanned or empty — OCR not done' });
      finish({ ok: true, kind: 'PDF_TEXT', text, chars: text.length, numPages: m.numPages, pagesRead: m.pagesRead, info: m.info });
    });
    w.on('error', (e) => finish({ ok: false, kind: /heap|memory/i.test(String(e && e.message)) ? 'PDF_PARSER_MEMORY_LIMIT' : 'PDF_PARSER_ERROR', error: String(e && e.message).slice(0, 80), text: '', chars: 0 }));
    w.on('exit', (code) => finish({ ok: false, kind: 'PDF_PARSER_EXIT_' + code, text: '', chars: 0 }));
  });
}

module.exports = { pdfToText, pdfjsToText, version, DEFAULT_BIN, minimalEnv };
