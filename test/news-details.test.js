'use strict';
/* @test:unit — new module (03-10-2026): the full text behind a headline — filing PDF (pdf.js, vendored),
   article body (schema.org articleBody, else real paragraphs), honest status when it cannot be read. */
const assert = require('assert'); const fs = require('fs'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const D = require('../news-details.js');
console.log('news-details\n');
const body = 'Vedanta Aluminium Metal Limited on Friday announced its production numbers for the second quarter ended September 30, 2026, reporting its highest-ever quarterly aluminium production. '.repeat(3);
const html1 = `<html><head><script type="application/ld+json">{"@type":"NewsArticle","headline":"x","articleBody":${JSON.stringify(body)}}</script></head><body><p>menu</p></body></html>`;
ok(D.articleText(html1).how === 'articleBody' && D.articleText(html1).text.startsWith('Vedanta Aluminium'), 'article body from the page\'s schema.org articleBody');
const html2 = `<article><p>blCenterIconDiv.innerHTML = spanSvg; blLoaderDiv.appendChild(blCenterLoadDiv); var a = 1;</p><p>Tata Trusts chairman Noel Tata has once again questioned the re-appointment of the chairman in a letter to the board.</p><p>Subscribe to our newsletter and download the app for the best experience on our site today.</p></article>`;
const a2 = D.articleText(html2); ok(a2.how === 'paragraphs' && /^Tata Trusts/.test(a2.text) && !/innerHTML|Subscribe/.test(a2.text), 'without articleBody: real paragraphs only — page script and site boilerplate left out');
(async () => {
  const pdf = fs.readFileSync(path.join(__dirname, 'fixtures', 'tiny-filing.pdf'));
  const r = await D.pdfText(pdf); ok(r.pages === 1 && /supply order worth Rs 2\.83 crore/.test(r.text) && /second line/.test(r.text), 'PDF text read with the vendored pdf.js (no install)');
  const fakeFetch = (bodyBuf, type, status = 200) => async () => ({ ok: status === 200, status, headers: { get: () => type }, arrayBuffer: async () => bodyBuf, text: async () => String(bodyBuf) });
  const ok1 = await D.readDetails({ link: 'https://nsearchives.nseindia.com/corporate/X.pdf' }, { fetch: fakeFetch(pdf, 'application/pdf') });
  ok(ok1.status === 'ok' && ok1.how === 'pdf' && ok1.chars > 50, 'filing link → PDF read, status ok');
  /* a real no-text-layer PDF (empty text stream), not a byte-patched one: pdf.js still reads the
     patched file text out of its content stream, so the old in-test patch never reached the scanned branch. */
  const scannedPdf = fs.readFileSync(path.join(__dirname, 'fixtures', 'tiny-filing-scanned.pdf'));
  const sc = await D.readDetails({ link: 'https://x/y.pdf' }, { fetch: fakeFetch(scannedPdf, 'application/pdf') });
  ok(sc.status === 'scanned' && /open the PDF/.test(sc.note), 'a PDF with no text layer is said to be scanned — never guessed');
  const pw = await D.readDetails({ link: 'https://www.livemint.com/x.html' }, { fetch: fakeFetch(Buffer.from('<p>Short teaser paragraph of a premium story that continues behind the wall for subscribers only.</p> This is a premium article'), 'text/html') });
  ok(pw.status === 'partial' && /paywalled/.test(pw.note), 'paywalled story: kept as partial, said so');
  const f404 = await D.readDetails({ link: 'https://x/z.html' }, { fetch: fakeFetch(Buffer.from(''), 'text/html', 404) });
  ok(f404.status === 'failed' && /404/.test(f404.error), 'a refused page is a failure with its reason');
  /* 03-10-2026 v2: NSE XBRL forms and SEBI pages that only frame a PDF (both had failed with "no article text") */
  const xml = fs.readFileSync(path.join(__dirname, 'fixtures', 'nse-xbrl-reg30-20261003.xml'));
  const xb = await D.readDetails({ link: 'https://nsearchives.nseindia.com/corporate/xbrl/REG30_Restructuring_624_WebXMLFile_20261003_160528861.xml' }, { fetch: fakeFetch(xml, 'text/xml') });
  ok(xb.status === 'ok' && xb.how === 'xbrl' && /Name Of The Company: WIPRO LIMITED/.test(xb.text) && /Rationale For Amalgamation Or Merger: The transaction/.test(xb.text) && !/: (0|false)$/m.test(xb.text) && !/Domain\d/.test(xb.text), 'NSE XBRL form read as "Label: value" lines; zero / false / domain markers left out');
  const page = fs.readFileSync(path.join(__dirname, 'fixtures', 'sebi-circular-iframe-20261003.html'));
  ok(D.embeddedPdf(String(page), 'https://www.sebi.gov.in/legal/circulars/oct-2026/x.html') === 'https://www.sebi.gov.in/sebi_data/attachdocs/oct-2026/1790852162769.pdf', 'SEBI page: the framed PDF found (iframe …/web/?file=…pdf)');
  const asked = [];
  const sebiFetch = async (u) => { asked.push(u); return /\.pdf$/.test(u) ? { ok: true, status: 200, headers: { get: () => 'application/pdf' }, arrayBuffer: async () => pdf } : { ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => String(page) }; };
  const sb = await D.readDetails({ link: 'https://www.sebi.gov.in/legal/circulars/oct-2026/display-of-investor-awareness_104858.html' }, { fetch: sebiFetch });
  ok(sb.status === 'ok' && sb.how === 'pdf (embedded)' && /supply order worth/.test(sb.text) && asked.length === 2 && /attachdocs/.test(asked[1]), 'SEBI page → its framed PDF is read (2 reads: page, then PDF)');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
