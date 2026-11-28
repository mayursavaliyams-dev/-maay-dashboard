// Read-only table audit of every rail page at 1440 and 390: per table rows, cols, sideways overflow,
// whether ui-table.js enhanced it, whether a vertical inner scroll box exists, page length.
const puppeteer = require('C:/Expiry-Friday-5x/node_modules/puppeteer-core');
const fs = require('fs');
const exe = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find((p) => fs.existsSync(p));
const rail = fs.readFileSync('C:/Expiry-Friday-5x/public/js/rail.js', 'utf8');
const pages = [...new Set([...rail.matchAll(/h: '(\/[a-z0-9\-]+\.html)'/g)].map((m) => m[1]))];
const OUT = process.argv[2] || 'reports/ui/table-audit.json';   // usage: node tools/ui-audit/table-audit.js [out.json]
(async () => {
  const br = await puppeteer.launch({ executablePath: exe, headless: 'new', args: ['--no-first-run'] });
  const res = [];
  const q = pages.slice();
  async function worker() {
    while (q.length) {
      const u = q.shift();
      for (const w of [1440, 390]) {
        const p = await br.newPage();
        await p.setViewport({ width: w, height: w === 390 ? 844 : 900 });
        try { await p.goto('http://127.0.0.1:3000' + u, { waitUntil: 'networkidle2', timeout: 25000 }); } catch (e) {}
        await new Promise((r) => setTimeout(r, 2500));
        let r;
        try {
          r = await p.evaluate(() => {
            const vw = innerWidth, se = document.scrollingElement;
            const tables = [...document.querySelectorAll('table')].filter((t) => t.offsetParent && t.querySelectorAll('tr').length > 1);
            const scroller = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const cs = getComputedStyle(a); if (/(auto|scroll)/.test(cs.overflowX) || /(auto|scroll)/.test(cs.overflowY)) return a; } return null; };
            const t = tables.map((tb) => {
              const box = scroller(tb), r = tb.getBoundingClientRect();
              const head = tb.tHead ? tb.tHead.rows[0] : tb.rows[0];
              const cols = head ? head.cells.length : 0;
              const vBox = box && /(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight + 20;
              return { rows: tb.querySelectorAll('tbody tr').length, cols, w: Math.round(r.width),
                sideways: box ? Math.max(0, box.scrollWidth - box.clientWidth) : Math.max(0, Math.round(r.right - vw)),
                offScreen: Math.round(r.right - vw) > 4 && !box, vBox: !!vBox, uiTable: !!(tb.closest('.uit-wrap, [data-uit]') || tb.classList.contains('uit') || tb.__uit), cards: !!tb.closest('.uit-cards') };
            });
            return { screens: +(se.scrollHeight / innerHeight).toFixed(1), pageSideways: Math.max(0, se.scrollWidth - vw), tables: t };
          });
        } catch (e) { r = { error: String(e.message).slice(0, 80) }; }
        res.push({ page: u, w, ...r });
        await p.close();
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  await br.close();
  fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
  console.log('pages', pages.length, 'rows', res.length);
})();
