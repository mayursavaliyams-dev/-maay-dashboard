// bigmove12 STEP 6 - print data-s3/bigmove12/html/BigMove_<expiry>.html -> reports/s3/bigmove12/BigMove_<expiry>.pdf (A4 landscape).
// Local Chrome via puppeteer-core; file:// only, no network.
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module';
const require = createRequire(import.meta.url); const puppeteer = require('puppeteer-core');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
const IN = path.join(ROOT, 'data-s3', 'bigmove12', 'html'), OUT = path.join(ROOT, 'reports', 's3', 'bigmove12'); fs.mkdirSync(OUT, { recursive: true });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const b = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--allow-file-access-from-files', '--disable-extensions'] });
for (const f of fs.readdirSync(IN).filter((x) => x.endsWith('.html')).sort()) {
  const pg = await b.newPage(); await pg.goto('file:///' + path.join(IN, f).split(path.sep).join('/'), { waitUntil: 'load', timeout: 120000 });
  await pg.evaluateHandle('document.fonts.ready');
  const out = path.join(OUT, f.replace('.html', '.pdf'));
  await pg.pdf({ path: out, format: 'A4', landscape: true, printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: `<div style="font-size:7px;width:100%;text-align:right;padding-right:10mm">${f.replace('.html', '')} · <span class=pageNumber></span>/<span class=totalPages></span></div>`, margin: { top: '9mm', bottom: '11mm', left: '9mm', right: '9mm' } });
  console.log(out, (fs.statSync(out).size / 1e6).toFixed(2), 'MB'); await pg.close();
}
await b.close();
