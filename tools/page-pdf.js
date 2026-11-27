'use strict';
/* tools/page-pdf.js — save a bot page as PDF after its data has loaded (owner 27-11-2026: Morning Brief / Day Report PDFs).
 * Uses the installed Microsoft Edge through puppeteer-core (no download). Waits for the network to go idle plus a
 * settle delay, hides the rail / ticker / ui-kit bars, prints A4 landscape. Loopback page only — never a remote URL.
 *
 *   node tools/page-pdf.js <path-on-bot> <out.pdf>        e.g. /day-report.html?day=2026-11-27 reports/daily-pdf/x.pdf
 *   node tools/page-pdf.js morning | evening              today's Morning Brief / Day Report → reports/daily-pdf/
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => fs.existsSync(p));
const istDay = () => new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);

async function save(pagePath, out) {
  if (!/^\/[\w./?=&%-]*$/.test(pagePath)) throw new Error('bot page path only, e.g. /day-report.html');
  if (!EDGE) throw new Error('Microsoft Edge not found');
  const puppeteer = require('puppeteer-core');
  const b = await puppeteer.launch({ executablePath: EDGE, headless: true, args: ['--disable-gpu', '--no-first-run'] });
  try {
    const p = await b.newPage();
    await p.setViewport({ width: 1400, height: 900 });
    await p.goto('http://127.0.0.1:3000' + pagePath, { waitUntil: 'networkidle0', timeout: 60e3 });
    await new Promise((r) => setTimeout(r, 2500));
    await p.addStyleTag({ content: '.agrail,.agtk,.agrail-open-btn,.ag-export,.uik-top,.uik-bottom,.uik-sheet{display:none!important}body{padding:0!important}' });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await p.pdf({ path: out, format: 'A4', landscape: true, printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '8mm', right: '8mm' } });
  } finally { await b.close(); }
  return { out, bytes: fs.statSync(out).size };
}

module.exports = { save };
if (require.main === module) {
  const [a, b] = process.argv.slice(2); const dir = path.join(ROOT, 'reports', 'daily-pdf'); const d = istDay();
  const job = a === 'morning' ? ['/morning-brief.html', path.join(dir, `morning-brief-${d}.pdf`)]
    : a === 'evening' ? [`/day-report.html?day=${d}`, path.join(dir, `day-report-${d}.pdf`)] : [a, b];
  save(job[0], job[1]).then((r) => console.log(JSON.stringify(r))).catch((e) => { console.error(e.message); process.exit(1); });
}
