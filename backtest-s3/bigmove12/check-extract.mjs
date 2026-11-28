// bigmove12 STEP 8 helper - text of every page of each PDF (pdfjs, no eval) -> data-s3/bigmove12/check-pages.json
import fs from 'fs'; import path from 'path';
const pdfjs = await import('file:///C:/Expiry-Friday-5x/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
const DIR = 'C:/Expiry-Friday-5x/reports/s3/bigmove12', out = {};
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.pdf')).sort()) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(path.join(DIR, f))), isEvalSupported: false }).promise;
  out[f] = [];
  for (let p = 1; p <= doc.numPages; p++) { const t = await (await doc.getPage(p)).getTextContent(); out[f].push(t.items.map((i) => i.str).join(' ')); }
}
fs.writeFileSync('C:/Expiry-Friday-5x/data-s3/bigmove12/check-pages.json', JSON.stringify(out));
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length}p`).join('\n'));
