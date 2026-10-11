#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   ui-token-drift — find hard-coded colours in public/*.html that are EXACTLY a
   token's dark value, and (with --apply) replace them with the token.

   USAGE
     node tools/ui-token-drift.js report [page.html …]     counts only, nothing written
     node tools/ui-token-drift.js apply  page.html …       rewrite those pages in place
     add --json to print the per-file table as JSON (docs/230 is built from it)

   WHAT COUNTS AS A "STRAIGHT MAPPING"
     Only a literal whose value equals the token's value in the DEFAULT (dark)
     theme — so the dark look cannot change by a single pixel, and the light
     theme gets the token's light value for free. Anything else (#fff, a
     slightly different blue, rgba(255,255,255,.05)) is LEFT ALONE and counted
     as "remaining", because choosing its token is a design decision.

   WHERE IT LOOKS
     Only CSS contexts: <style> blocks and style="…" attributes OUTSIDE <script>.
     Colours inside JavaScript are never touched — a canvas fillStyle cannot read
     var(--x), and a string that only looks like CSS may not be. Comments inside
     <style> are skipped so a note quoting an old value stays true.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const path = require('path');

const PUB = path.join(__dirname, '..', 'public');
const DEFINED = new Set([...fs.readFileSync(path.join(PUB, 'css', 'tokens.css'), 'utf8').matchAll(/(--[a-z0-9-]+)\s*:/gi)].map(m => m[1]));

/* literal (dark value, as tokens.css defines it) → token */
const HEX = {
  '#070a10': '--bg', '#0a0e16': '--bg2', '#0d1420': '--panel', '#111a28': '--panel2', '#16223a': '--panel-3',
  '#1a2536': '--border', '#22314a': '--border2',
  '#e6edf6': '--text', '#8291a8': '--muted', '#5a6a80': '--dim', '#556274': '--dim2', '#4a5568': '--faint',
  '#26d0a0': '--green', '#ff5470': '--red', '#5b9cff': '--blue', '#ffc24b': '--amber',
  '#3ad0e0': '--cyan', '#a78bff': '--violet', '#ff8c42': '--orange',
  /* soft text + deep surfaces (tokens.css, 2026-10-10): literals several pages shared */
  '#cfe0ff': '--text-soft', '#dbe4f0': '--text-2', '#eaf2ff': '--text-bright',
  '#9fb0c8': '--muted-soft', '#7c8aa0': '--muted-2',
  '#a6f1dd': '--up-soft', '#ffc8d1': '--down-soft', '#ffe2a0': '--warn-soft', '#b9d7ff': '--info-soft',
  '#0f2135': '--info-surface', '#24304a': '--line-3',
  '#0c241d': '--up-surface', '#2a0c14': '--down-surface', '#291f0c': '--warn-surface',
};
const RGBA = {
  '38,208,160,.12': '--green-dim', '38,208,160,.42': '--green-line',
  '255,84,112,.11': '--red-dim', '255,84,112,.42': '--red-line',
  '255,194,75,.12': '--amber-dim', '255,194,75,.45': '--amber-line',
  '91,156,255,.11': '--blue-dim',
};
const normRgba = s => s.replace(/\s+/g, '').replace(/(^|,)0\./g, '$1.');
/* Tier 2 — a translucent tint of a token hue at any alpha. color-mix(in srgb,
   var(--x) N%, transparent) paints EXACTLY rgba(r,g,b,N/100) when --x is the dark
   value, so the dark look is unchanged; the light theme gets its own hue. */
const HUE = {
  '38,208,160': '--green', '255,84,112': '--red', '91,156,255': '--blue', '255,194,75': '--amber',
  '58,208,224': '--cyan', '167,139,255': '--violet', '255,140,66': '--orange',
  '130,145,168': '--muted', '230,237,246': '--text', '7,10,16': '--bg', '13,20,32': '--panel', '26,37,54': '--border',
};
function tint(inner) {
  const p = normRgba(inner).split(',');
  if (p.length !== 4) return null;
  const t = HUE[p.slice(0, 3).join(',')];
  const a = Number(p[3]);
  if (!t || !(a > 0 && a < 1)) return null;
  const pct = Math.round(a * 1000) / 10;
  return { t, css: `color-mix(in srgb, var(${t}) ${pct}%, transparent)` };
}

/* replace inside one CSS string, skipping /* comments *\/ ; returns [out, counts, remaining] */
function mapCss(css, counts, remain) {
  return css.split(/(\/\*[\s\S]*?\*\/)/).map((seg, i) => {
    if (i % 2) return seg;                                    // a comment: untouched
    seg = seg.replace(/#[0-9a-fA-F]{6}\b/g, m => {
      const t = HEX[m.toLowerCase()];
      if (!t) { remain.n++; remain.list[m.toLowerCase()] = (remain.list[m.toLowerCase()] || 0) + 1; return m; }
      const k = m.toLowerCase() + ' → var(' + t + ')'; counts[k] = (counts[k] || 0) + 1;
      return 'var(' + t + ')';
    });
    seg = seg.replace(/rgba\(([^)]*)\)/g, (m, inner) => {
      const t = RGBA[normRgba(inner)];
      const tt = !t && tint(inner);
      if (tt) {
        const k = 'rgba(' + normRgba(inner) + ') → color-mix(' + tt.t + ')'; counts[k] = (counts[k] || 0) + 1;
        return tt.css;
      }
      if (!t) { remain.n++; const key = 'rgba(' + normRgba(inner) + ')'; remain.list[key] = (remain.list[key] || 0) + 1; return m; }
      const k = 'rgba(' + normRgba(inner) + ') → var(' + t + ')'; counts[k] = (counts[k] || 0) + 1;
      return 'var(' + t + ')';
    });
    /* var(--x, #literal) became var(--x, var(--y)): the fallback only ever served a
       page that failed to load tokens.css. When tokens.css defines --x, keep var(--x). */
    seg = seg.replace(/var\((--[a-z0-9-]+)\s*,\s*var\((--[a-z0-9-]+)\)\)/g, (m, x) => (DEFINED.has(x) ? `var(${x})` : m));
    seg.replace(/#[0-9a-fA-F]{3}\b(?![0-9a-fA-F])/g, m => { remain.n++; remain.list[m.toLowerCase()] = (remain.list[m.toLowerCase()] || 0) + 1; return m; });
    return seg;
  }).join('');
}

function processPage(src) {
  const counts = {}, remain = { n: 0, list: {} };
  let jsLiterals = 0;
  /* split out <script> blocks; only the HTML between them is CSS-eligible */
  const parts = src.split(/(<script\b[\s\S]*?<\/script>)/i);
  const out = parts.map((p, i) => {
    if (i % 2) { jsLiterals += (p.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-fA-F])|rgba?\([^)]*\)/g) || []).length; return p; }
    p = p.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, a, css, b) => a + mapCss(css, counts, remain) + b);
    p = p.replace(/(\sstyle=")([^"]*)(")/gi, (m, a, css, b) => a + mapCss(css, counts, remain) + b);
    return p;
  }).join('');
  return { out, counts, remaining: remain, jsLiterals };
}

function main() {
  const args = process.argv.slice(2);
  const mode = args[0];
  const json = args.includes('--json');
  const names = args.slice(1).filter(a => !a.startsWith('--'));
  if (!['report', 'apply'].includes(mode)) { console.error('usage: node tools/ui-token-drift.js report|apply [page.html …] [--json]'); process.exit(2); }
  if (mode === 'apply' && !names.length) { console.error('apply needs explicit page names'); process.exit(2); }
  const pages = names.length ? names : fs.readdirSync(PUB).filter(f => f.endsWith('.html')).sort();
  const table = [];
  for (const f of pages) {
    const file = path.join(PUB, f);
    const src = fs.readFileSync(file, 'utf8');
    const r = processPage(src);
    const replaced = Object.values(r.counts).reduce((a, b) => a + b, 0);
    if (mode === 'apply' && replaced) fs.writeFileSync(file, r.out);
    table.push({ file: f, replaced, counts: r.counts, remainingCss: r.remaining.n, remainingTop: Object.entries(r.remaining.list).sort((a, b) => b[1] - a[1]).slice(0, 6), jsLiterals: r.jsLiterals });
  }
  if (json) { console.log(JSON.stringify(table, null, 1)); return; }
  for (const t of table) {
    console.log(`${t.file.padEnd(26)} replaced ${String(t.replaced).padStart(3)}   remaining CSS literals ${String(t.remainingCss).padStart(3)}   colour literals in JS ${String(t.jsLiterals).padStart(3)}`);
    for (const [k, v] of Object.entries(t.counts)) console.log(`      ${k} ×${v}`);
  }
}
main();
