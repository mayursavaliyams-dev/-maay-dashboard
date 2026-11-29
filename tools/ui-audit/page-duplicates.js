// Read-only: which rail pages read the same data (API routes / static json) → likely doing the same job.
const fs = require('fs'), path = require('path');
const PUB = 'C:/Expiry-Friday-5x/public';
const rail = fs.readFileSync(PUB + '/js/rail.js', 'utf8');
const re = /\{ h: '(\/[a-z0-9-]+\.html)',\s*i: '([^']*)',\s*t: '([^']*)',\s*k: '([a-z]+)'(?:,\s*s: '([^']*)')?(?:,\s*hub: '([a-z]+)')?/g;
const rows = []; const seen = {}; let m;
while ((m = re.exec(rail))) { if (seen[m[1]]) { rows.push({ dupRail: m[1] }); continue; } seen[m[1]] = 1; rows.push({ h: m[1], t: m[3], k: m[4], s: m[5] || '', hub: m[6] || '' }); }
const SHARED = /^(ui-kit|rail|fit|mobile-fit|export-kit|news-chip|scroll-jump|ticker|contract-name|links|ui-help|ui-table|age-chip|last-session|agchart|lightweight-charts|agcatch|tokens|app)\b/;
function srcOf(h) {
  const f = PUB + h; if (!fs.existsSync(f)) return null;
  let s = fs.readFileSync(f, 'utf8');
  const own = [...s.matchAll(/<script[^>]+src="\/js\/([a-z0-9-]+)\.js/g)].map((x) => x[1]).filter((n) => !SHARED.test(n));
  for (const n of own) { const p = PUB + '/js/' + n + '.js'; if (fs.existsSync(p)) s += '\n' + fs.readFileSync(p, 'utf8'); }
  return { s, own };
}
const out = [];
for (const r of rows) {
  if (!r.h || r.k === 'old') continue;
  const x = srcOf(r.h); if (!x) { out.push({ ...r, missing: true, apis: [] }); continue; }
  const apis = new Set();
  for (const a of x.s.matchAll(/['"`](\/api\/[a-z0-9_\-\/]+)/gi)) apis.add(a[1].replace(/\/+$/, '').replace(/\/(\$\{[^}]*\}|:[a-z]+)$/i, ''));
  for (const a of x.s.matchAll(/['"`](\/[a-z0-9\-]+\.json)/gi)) apis.add(a[1]);
  const iframes = [...x.s.matchAll(/<iframe[^>]+src="([^"]+)"/g)].map((q) => q[1]);
  const h1 = (x.s.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1];
  out.push({ ...r, apis: [...apis].sort(), own: x.own, iframes, h1: h1 ? h1.replace(/<[^>]+>/g, '').trim().slice(0, 60) : '', bytes: x.s.length });
}
// pairwise overlap
const pairs = [];
for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
  const A = out[i].apis, B = out[j].apis; if (!A.length || !B.length) continue;
  const inter = A.filter((a) => B.includes(a)); if (inter.length < 1) continue;
  const jac = inter.length / new Set(A.concat(B)).size;
  const cover = inter.length / Math.min(A.length, B.length);
  if (cover >= 0.6) pairs.push({ a: out[i].h, b: out[j].h, ta: out[i].t, tb: out[j].t, inter, jac: +jac.toFixed(2), cover: +cover.toFixed(2), na: A.length, nb: B.length });
}
pairs.sort((x, y) => y.cover - x.cover || y.jac - x.jac);
fs.writeFileSync(process.argv[2] || 'reports/ui/page-duplicates.json', JSON.stringify({ pages: out, pairs, railDup: rows.filter((r) => r.dupRail).map((r) => r.dupRail) }, null, 1));
console.log('pages', out.length, 'pairs', pairs.length, 'rail duplicates', rows.filter((r) => r.dupRail).map((r) => r.dupRail).join(', ') || 0);
console.log('no API at all:', out.filter((p) => !p.apis.length).map((p) => p.h).join(', '));
for (const p of pairs.slice(0, 70)) console.log(p.cover.toFixed(2), p.jac.toFixed(2), (p.ta + ' [' + p.na + ']').padEnd(34), '≈', (p.tb + ' [' + p.nb + ']').padEnd(34), p.inter.slice(0, 4).join(' '));
