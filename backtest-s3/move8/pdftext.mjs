// move8: text of the first 3 pages of each PDF listed (one path per line in argv[2]) -> <pdf>.txt (pdfjs, no eval). Offline.
import fs from 'fs';
const pdfjs = await import('file:///C:/Expiry-Friday-5x/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
const list = fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/).filter(Boolean); let ok = 0, bad = 0;
for (const f of list) {
  const out = f + '.txt'; if (fs.existsSync(out)) { ok++; continue; }
  try {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(f)), isEvalSupported: false, verbosity: 0 }).promise;
    let t = ''; for (let p = 1; p <= Math.min(3, doc.numPages); p++) { const c = await (await doc.getPage(p)).getTextContent(); t += c.items.map((i) => i.str).join(' ') + '\n'; }
    fs.writeFileSync(out, t); ok++;
  } catch (e) { fs.writeFileSync(out, ''); bad++; }
}
console.log('pdftext ok', ok, 'bad', bad);
