#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   ui-shots — before/after screenshots + three measurements per page, per width,
   per colour scheme, against the RUNNING bot (default http://127.0.0.1:3000).

   USAGE
     node tools/ui-shots.js <label> [page.html …]
       label   free text, used in the file name: <page>-<width>-<theme>-<label>.png
               (the UI work uses "before" and "after")
       pages   default = every public/*.html except login.html
     env  UI_SHOTS_OUT      output folder (default reports/ui/<today IST>)
          UI_SHOTS_BROWSER  browser executable (default: Edge, then Chrome)
          UI_SHOTS_PAR      pages loading in parallel (default 1; measuring is always one tab at a time)
          UI_SHOTS_OVERRIDE_DIR  serve static files from this folder instead (re-measure a backup)

   WHAT IS MEASURED (written to <out>/<label>-summary.json)
     · scroll     ATTEMPTED, not read from scrollHeight (repo rule, docs/052):
                  scrollTo(0,1e5) then read scrollY; same across.
     · errors     console "error" messages and uncaught page exceptions.
     · contrast   visible text elements whose WCAG contrast against the colour
                  actually painted behind them is under 3:1 (count + 6 samples).
                  Gradients are approximated by their first colour stop, so this
                  is a screening number, not a certificate.

   The colour scheme is EMULATED (prefers-color-scheme), so a page that follows
   the OS theme renders it; a page that ignores it renders the same twice — which
   is itself the "before" fact for every page that has no light theme.
   Each run gets a fresh browser profile, so no saved theme or rail state leaks in.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = process.env.UI_SHOTS_BASE || 'http://127.0.0.1:3000';
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const OUT = path.resolve(ROOT, process.env.UI_SHOTS_OUT || path.join('reports', 'ui', today));
const PAR = Math.max(1, Number(process.env.UI_SHOTS_PAR) || 1);
const OVERRIDE = process.env.UI_SHOTS_OVERRIDE_DIR ? path.resolve(ROOT, process.env.UI_SHOTS_OVERRIDE_DIR) : null;
const SIZES = [{ w: 1440, h: 900 }, { w: 390, h: 844, mobile: true }];
const THEMES = ['light', 'dark'];

const CANDIDATES = [
  process.env.UI_SHOTS_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

const settle = ms => new Promise(r => setTimeout(r, ms));

/* one tab in front at a time (see the note in shoot()) */
let lockTail = Promise.resolve();
function frontLock() {
  let release;
  const mine = new Promise(r => { release = r; });
  const wait = lockTail;
  lockTail = lockTail.then(() => mine);
  return wait.then(() => release);
}

/* Runs inside the page. Kept free of closures so puppeteer can serialise it. */
function measureInPage() {
  window.scrollTo(0, 100000); const v = Math.round(window.scrollY);
  window.scrollTo(100000, 0); const h = Math.round(window.scrollX);
  window.scrollTo(0, 0);

  const parse = s => {
    const m = /rgba?\(([^)]+)\)/.exec(s || '');
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = c => {
    const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const bgOf = el => {
    const layers = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      let c = parse(cs.backgroundColor);
      if ((!c || c.a === 0) && /gradient/.test(cs.backgroundImage)) c = parse(cs.backgroundImage);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  };
  let total = 0, low = 0; const samples = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!/\S/.test([...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(''))) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const fg = parse(cs.color); if (!fg || fg.a === 0) continue;
    const bg = bgOf(el);
    const f = over(fg, bg);
    const L1 = lum(f), L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    total++;
    if (ratio < 3) {
      low++;
      if (samples.length < 6) samples.push({
        el: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''),
        text: el.textContent.trim().slice(0, 30), ratio: Math.round(ratio * 100) / 100 });
    }
  }
  /* dark surfaces: large boxes (outside the rail and the ticker, which are dark by
     design) whose painted background is dark. In the light theme any of these
     means a hard-coded dark panel the token swap did not reach. */
  let darkArea = 0; const darkSamples = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('.agrail,.agtk,.agrail-open-btn')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 160 || r.height < 36 || r.bottom < 0 || r.top > innerHeight) continue;
    const c = parse(getComputedStyle(el).backgroundColor);
    if (!c || c.a < 0.6) continue;
    if (lum(c) < 0.08) {
      const vis = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) * Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
      darkArea += vis;
      if (darkSamples.length < 4) darkSamples.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : ''));
    }
  }
  const root = document.documentElement;
  return { v, h, contrast: { total, low, samples },
           dark: { share: Math.round(1000 * darkArea / (innerWidth * innerHeight)) / 1000, samples: darkSamples },
           dataTheme: root.getAttribute('data-theme') || null,
           ui: root.getAttribute('data-ui') || (document.body && document.body.getAttribute('data-ui')) || null };
}

async function shoot(browser, page, label) {
  const name = page.replace(/\.html$/, '');
  const rows = [];
  for (const s of SIZES) for (const theme of THEMES) {
    const tab = await browser.newPage();
    const errors = [];
    tab.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    tab.on('pageerror', e => errors.push('PAGEERROR ' + String(e.message).slice(0, 200)));
    try {
      /* UI_SHOTS_OVERRIDE_DIR: serve any static file that exists there instead of the
         live one — so a "before" can be re-measured from a backup folder against the
         same live APIs, without stopping or touching the bot. */
      if (OVERRIDE) {
        await tab.setRequestInterception(true);
        tab.on('request', req => {
          try {
            const u = new URL(req.url());
            const f = path.join(OVERRIDE, decodeURIComponent(u.pathname).replace(/^\/+/, ''));
            if (u.origin === new URL(BASE).origin && !u.pathname.startsWith('/api/') && f.startsWith(OVERRIDE) && fs.existsSync(f) && fs.statSync(f).isFile()) {
              const ext = path.extname(f).toLowerCase();
              const type = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' }[ext] || 'application/octet-stream';
              return req.respond({ status: 200, contentType: type + '; charset=utf-8', body: fs.readFileSync(f) });
            }
          } catch (e) { errors.push('override: ' + e.message); }
          return req.continue();
        });
      }
      await tab.setViewport({ width: s.w, height: s.h, isMobile: !!s.mobile, hasTouch: !!s.mobile, deviceScaleFactor: 1 });
      await tab.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
      /* The bot is live and can be restarted by someone else mid-run; a refused
         connection is retried (3 x 10 s) instead of being recorded as a page fault. */
      for (let attempt = 1; ; attempt++) {
        try { await tab.goto(`${BASE}/${page}`, { waitUntil: 'load', timeout: 45000 }); break; }
        catch (e) {
          if (attempt >= 4 || !/ERR_CONNECTION_REFUSED|ERR_EMPTY_RESPONSE|ERR_CONNECTION_RESET/.test(e.message)) throw e;
          await settle(10000);
        }
      }
      await settle(3000);
      /* Measured 2026-10-10: a tab that is not in front gets no requestAnimationFrame,
         so fit.js never re-measures and a page that fits reads as scrolling (iv-oi-ema
         111 px in a background tab, 0 px in front), and its screenshot can time out.
         Pages load in parallel; the measurement and the picture are taken one tab at
         a time, in front, after a short settle. */
      const release = await frontLock();
      let m;
      const file = `${name}-${s.w}-${theme}-${label}.png`;
      try {
        await tab.bringToFront();
        await settle(1200);
        m = await tab.evaluate(measureInPage);
        await tab.screenshot({ path: path.join(OUT, file) });
      } finally { release(); }
      rows.push({ page, width: s.w, theme, file, ...m, errors });
    } catch (e) {
      rows.push({ page, width: s.w, theme, fail: String(e.message).split('\n')[0], errors });
    } finally { await tab.close(); }
  }
  return rows;
}

async function main() {
  const [label, ...names] = process.argv.slice(2);
  if (!label) { console.error('usage: node tools/ui-shots.js <label> [page.html …]'); process.exit(2); }
  const pages = names.length ? names : fs.readdirSync(path.join(ROOT, 'public'))
    .filter(f => f.endsWith('.html') && f !== 'login.html').sort();
  fs.mkdirSync(OUT, { recursive: true });

  const puppeteer = require('puppeteer-core');
  const exe = CANDIDATES.find(c => fs.existsSync(c));
  if (!exe) { console.error('no Edge/Chrome found — set UI_SHOTS_BROWSER'); process.exit(2); }
  const profile = path.join(os.tmpdir(), 'ui-shots-' + process.pid + '-' + Date.now());
  const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', userDataDir: profile,
    args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'] });

  const all = [];
  const queue = pages.slice();
  async function worker() {
    while (queue.length) {
      const p = queue.shift();
      const rows = await shoot(browser, p, label);
      all.push(...rows);
      for (const r of rows) {
        console.log(`${p.padEnd(24)} ${String(r.width).padStart(4)} ${r.theme.padEnd(5)} ` + (r.fail ? 'FAIL ' + r.fail
          : `scroll v=${r.v} h=${r.h}  lowContrast ${r.contrast.low}/${r.contrast.total}  darkShare ${r.dark.share}  errors ${r.errors.length}  data-theme=${r.dataTheme || '-'} ui=${r.ui || '-'}`));
      }
    }
  }
  await Promise.all(Array.from({ length: PAR }, worker));
  await browser.close();
  try { fs.rmSync(profile, { recursive: true, force: true }); }
  catch (e) { console.log('profile left for the OS to clean: ' + profile + ' (' + e.code + ')'); }

  const sumFile = path.join(OUT, `${label}-summary.json`);
  let prev = [];
  try { prev = JSON.parse(fs.readFileSync(sumFile, 'utf8')); } catch (_) { prev = []; }
  const key = r => `${r.page}|${r.width}|${r.theme}`;
  const merged = new Map(prev.map(r => [key(r), r]));
  for (const r of all) merged.set(key(r), r);
  fs.writeFileSync(sumFile, JSON.stringify([...merged.values()].sort((a, b) => key(a) < key(b) ? -1 : 1), null, 1));
  console.log(`\n${all.length} shots → ${OUT}`);
}

main().catch(e => { console.error(e); process.exit(1); });
