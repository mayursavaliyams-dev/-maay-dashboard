#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   ui-smoke-headless — headless Edge checks of the v2 pages against the RUNNING bot
   (UI Steps 8 + 10, docs/232-UI-UPGRADE-REPORT.md). NOT part of `npm test` (no
   browser there): run by hand, it never writes to data/ and never posts.

   USAGE
     node test/ui-smoke-headless.js <mode> [page.html …]
       mode   perf   first paint, DOMContentLoaded, load, page JS bytes (excl. /vendor/)
              a11y   Lighthouse-style accessibility audits (weighted pass/fail → score 0-100)
              smoke  page loads, console errors, deep links open the right candle,
                     badges + toast render for fixture states
              all    the three above
       pages  default = every public/*.html carrying data-ui="v2"
     env  UI_BASE (default http://127.0.0.1:3000) · UI_BROWSER (default Edge, then Chrome)
          UI_OUT  folder for <mode>-<label>.json (default reports/ui/<today IST>)
          UI_LABEL label in the file name (default "now")

   HONESTY
     · a11y is an equivalent of Lighthouse's accessibility category, NOT Lighthouse:
       axe-core is not installed in this repo, so the audits are written here
       (contrast AA, names of buttons/links/images/form fields, lang, title,
       duplicate ids, valid roles, focus visible, tabindex). The score uses
       Lighthouse's rule — an audit counts only if it has zero failures.
     · Contrast reads the colour actually painted behind the text (alpha-composited
       up the tree); gradients count as their first stop — a screening number.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const BASE = process.env.UI_BASE || 'http://127.0.0.1:3000';
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const OUT = path.resolve(ROOT, process.env.UI_OUT || path.join('reports', 'ui', today));
const LABEL = process.env.UI_LABEL || 'now';
const BROWSERS = [process.env.UI_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].filter(Boolean);
const settle = (ms) => new Promise((r) => setTimeout(r, ms));

function v2Pages() {
  return fs.readdirSync(PUB).filter((f) => f.endsWith('.html') && f !== 'login.html')
    .filter((f) => /<html[^>]*data-ui="v2"/.test(fs.readFileSync(path.join(PUB, f), 'utf8').slice(0, 600))).sort();
}

/* ── in-page: performance ─────────────────────────────────────────────── */
function perfInPage() {
  const paint = {};
  performance.getEntriesByType('paint').forEach((p) => { paint[p.name] = Math.round(p.startTime); });
  const nav = performance.getEntriesByType('navigation')[0] || {};
  let js = 0, jsVendor = 0, css = 0, n = 0; const big = [];
  performance.getEntriesByType('resource').forEach((r) => {
    const size = r.decodedBodySize || r.encodedBodySize || 0;
    if (r.initiatorType === 'script' || /\.js(\?|$)/.test(r.name)) {
      if (/\/vendor\/|lightweight-charts/.test(r.name)) jsVendor += size; else { js += size; n++; }
      if (size > 40000) big.push({ url: r.name.replace(location.origin, ''), kb: Math.round(size / 1024) });
    } else if (/\.css(\?|$)/.test(r.name)) css += size;
  });
  let inline = 0;
  document.querySelectorAll('script:not([src])').forEach((s) => { inline += s.textContent.length; });
  return { fp: paint['first-paint'] == null ? null : paint['first-paint'], fcp: paint['first-contentful-paint'] == null ? null : paint['first-contentful-paint'],
    dcl: Math.round(nav.domContentLoadedEventEnd || 0), load: Math.round(nav.loadEventEnd || 0),
    jsKB: Math.round((js + inline) / 1024), jsFiles: n, inlineKB: Math.round(inline / 1024), vendorKB: Math.round(jsVendor / 1024), cssKB: Math.round(css / 1024),
    domNodes: document.getElementsByTagName('*').length, rows: document.querySelectorAll('tbody tr').length, big };
}

/* ── in-page: accessibility audits ────────────────────────────────────── */
function a11yInPage() {
  const parse = (s) => { const m = /rgba?\(([^)]+)\)/.exec(s || ''); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const over = (t, u) => ({ r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a), a: 1 });
  const bgOf = (el) => { const L = []; for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); let c = parse(cs.backgroundColor); if ((!c || c.a === 0) && /gradient/.test(cs.backgroundImage)) c = parse(cs.backgroundImage); if (c && c.a > 0) { L.push(c); if (c.a >= 1) break; } } let b = { r: 255, g: 255, b: 255, a: 1 }; const bodyBg = parse(getComputedStyle(document.body).backgroundColor); if (bodyBg && bodyBg.a >= 1 && !L.length) b = bodyBg; for (let i = L.length - 1; i >= 0; i--) b = over(L[i], b); return b; };
  const vis = (el) => { const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0; };
  const tag = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '');
  const name = (el) => {
    const t = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    if (t(el.getAttribute('aria-label'))) return t(el.getAttribute('aria-label'));
    const lb = el.getAttribute('aria-labelledby'); if (lb) { const s = lb.split(/\s+/).map((i) => { const x = document.getElementById(i); return x ? x.textContent : ''; }).join(' '); if (t(s)) return t(s); }
    if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l && t(l.textContent)) return t(l.textContent); }
    const wrap = el.closest('label'); if (wrap && t(wrap.textContent)) return t(wrap.textContent);
    if (/^(INPUT)$/.test(el.tagName) && /^(button|submit|reset)$/i.test(el.type) && t(el.value)) return t(el.value);
    if (!/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && t(el.textContent)) return t(el.textContent);
    const img = el.querySelector && el.querySelector('img[alt]'); if (img && t(img.alt)) return t(img.alt);
    if (t(el.getAttribute('title'))) return t(el.getAttribute('title'));
    if (t(el.getAttribute('placeholder'))) return t(el.getAttribute('placeholder')) + ' (placeholder only)';
    return '';
  };
  const audits = {};
  const add = (id, weight, fails, total) => { const by = {}; fails.forEach((x) => { const k = String(x).replace(/ "[^"]*"/, ''); by[k] = (by[k] || 0) + 1; }); const top = Object.keys(by).sort((p, q) => by[q] - by[p]).slice(0, 8).map((k) => k + ' ×' + by[k]); audits[id] = { weight, pass: fails.length === 0, fails: fails.length, total, samples: fails.slice(0, 3), top }; };

  // 1 contrast AA (text in view and below — the whole document)
  const cf = []; let ct = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (!/\S/.test([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''))) continue;
    if (!vis(el) || el.closest('[aria-hidden="true"],.agrail,svg,canvas')) continue;
    const cs = getComputedStyle(el); const fg = parse(cs.color); if (!fg || fg.a === 0) continue;
    if (el.disabled || el.closest('[disabled],[aria-disabled="true"]')) continue;            // WCAG: inactive controls are exempt
    const bg = bgOf(el), f = over(fg, bg), ratio = (Math.max(lum(f), lum(bg)) + 0.05) / (Math.min(lum(f), lum(bg)) + 0.05);
    const px = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700, large = px >= 24 || (bold && px >= 18.66);
    ct++;
    if (ratio < (large ? 3 : 4.5)) cf.push(tag(el) + ' "' + el.textContent.trim().slice(0, 24) + '" ' + ratio.toFixed(2) + (large ? ' (large)' : ''));
  }
  add('color-contrast', 7, cf, ct);
  // 2 image alt
  const imgs = [...document.querySelectorAll('img')]; add('image-alt', 10, imgs.filter((i) => !i.hasAttribute('alt')).map(tag), imgs.length);
  // 3 form labels
  const fields = [...document.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(vis);
  add('label', 7, fields.filter((f) => { const n = name(f); return !n || /\(placeholder only\)$/.test(n); }).map(tag), fields.length);
  // 4 button name
  const btns = [...document.querySelectorAll('button,[role=button]')].filter(vis); add('button-name', 10, btns.filter((b) => !name(b)).map(tag), btns.length);
  // 5 link name
  const links = [...document.querySelectorAll('a[href]')].filter(vis); add('link-name', 7, links.filter((a) => !name(a)).map(tag), links.length);
  // 6 html lang  7 title
  add('html-has-lang', 7, document.documentElement.lang ? [] : ['<html> has no lang'], 1);
  add('document-title', 7, document.title.trim() ? [] : ['empty <title>'], 1);
  // 8 duplicate ids
  const seen = {}, dup = []; document.querySelectorAll('[id]').forEach((e) => { if (seen[e.id]) dup.push('#' + e.id); seen[e.id] = 1; });
  add('duplicate-id', 3, [...new Set(dup)], Object.keys(seen).length);
  // 9 valid roles
  const ROLES = 'alert alertdialog application article banner button cell checkbox columnheader combobox complementary contentinfo definition dialog directory document feed figure form grid gridcell group heading img link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status switch tab table tablist tabpanel term textbox timer toolbar tooltip tree treegrid treeitem'.split(' ');
  const roled = [...document.querySelectorAll('[role]')]; add('aria-roles', 7, roled.filter((e) => e.getAttribute('role').split(/\s+/).some((r) => ROLES.indexOf(r) < 0)).map((e) => tag(e) + ' role=' + e.getAttribute('role')), roled.length);
  // 10 positive tabindex
  const ti = [...document.querySelectorAll('[tabindex]')]; add('tabindex', 3, ti.filter((e) => Number(e.getAttribute('tabindex')) > 0).map(tag), ti.length);
  // 11 aria-hidden must not hide focusable things
  const hf = [...document.querySelectorAll('[aria-hidden="true"] a[href],[aria-hidden="true"] button,[aria-hidden="true"] input')].filter((e) => vis(e) && e.tabIndex >= 0);
  add('aria-hidden-focus', 3, hf.map(tag), hf.length);
  // 12 a main landmark or a role=main
  add('landmark-one-main', 3, document.querySelector('main,[role=main]') ? [] : ['no <main> / role=main'], 1);
  let w = 0, got = 0; Object.keys(audits).forEach((k) => { w += audits[k].weight; if (audits[k].pass) got += audits[k].weight; });
  return { score: Math.round(100 * got / w), audits };
}

/* focus visible: Tab through the first focusable elements and compare the painted outline */
async function focusVisible(tab) {
  return tab.evaluate(async () => {
    const els = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[tabindex]')]
      .filter((e) => e.tabIndex >= 0 && !e.disabled && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden').slice(0, 25);
    const fails = [];
    for (const e of els) {
      e.focus({ focusVisible: true });
      if (document.activeElement !== e) continue;
      const cs = getComputedStyle(e);
      const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none');
      if (!ring) fails.push(e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : ''));
      e.blur();
    }
    return { total: els.length, fails };
  });
}

async function openTab(browser, page, w, h, theme) {
  const tab = await browser.newPage();
  const errors = [];
  tab.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  tab.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e.message).slice(0, 200)));
  await tab.setViewport({ width: w, height: h, isMobile: w < 600, hasTouch: w < 600, deviceScaleFactor: 1 });
  await tab.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme || 'dark' }]);
  return { tab, errors };
}
async function go(tab, url) {
  for (let i = 1; ; i++) {
    try { await tab.goto(url, { waitUntil: 'load', timeout: 45000 }); return; }
    catch (e) { if (i >= 3 || !/ERR_CONNECTION|ERR_EMPTY/.test(e.message)) throw e; await settle(8000); }
  }
}

async function perf(browser, pages) {
  const rows = [];
  for (const p of pages) {
    const { tab, errors } = await openTab(browser, p, 1440, 900, 'dark');
    try {
      const cdp = await tab.target().createCDPSession();
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });       // cold: nothing cached
      await go(tab, `${BASE}/${p}`);
      await tab.bringToFront(); await settle(2500);
      const m = await tab.evaluate(perfInPage);
      rows.push({ page: p, ...m, errors: errors.length });
      console.log(`${p.padEnd(24)} FCP ${String(m.fcp).padStart(5)} ms · load ${String(m.load).padStart(5)} ms · JS ${String(m.jsKB).padStart(4)} KB (+vendor ${m.vendorKB}) · DOM ${m.domNodes} · rows ${m.rows}`);
    } catch (e) { rows.push({ page: p, fail: e.message.split('\n')[0] }); console.log(p, 'FAIL', e.message.split('\n')[0]); }
    finally { await tab.close(); }
  }
  return rows;
}

async function a11y(browser, pages) {
  const rows = [];
  for (const p of pages) for (const theme of ['light', 'dark']) {
    const { tab } = await openTab(browser, p, 1440, 900, theme);
    try {
      await go(tab, `${BASE}/${p}`); await tab.bringToFront(); await settle(2500);
      const r = await tab.evaluate(a11yInPage);
      const fv = await focusVisible(tab);
      r.audits['focus-visible'] = { weight: 7, pass: fv.fails.length === 0, fails: fv.fails.length, total: fv.total, samples: fv.fails.slice(0, 5) };
      let w = 0, got = 0; Object.values(r.audits).forEach((a) => { w += a.weight; if (a.pass) got += a.weight; });
      r.score = Math.round(100 * got / w);
      const failing = Object.keys(r.audits).filter((k) => !r.audits[k].pass);
      rows.push({ page: p, theme, score: r.score, failing, audits: r.audits });
      console.log(`${p.padEnd(24)} ${theme.padEnd(5)} score ${String(r.score).padStart(3)} ${failing.map((k) => k + '(' + r.audits[k].fails + ')').join(' ')}`);
    } catch (e) { rows.push({ page: p, theme, fail: e.message.split('\n')[0] }); console.log(p, theme, 'FAIL', e.message.split('\n')[0]); }
    finally { await tab.close(); }
  }
  return rows;
}

async function smoke(browser, pages) {
  const rows = [];
  const ignore = (e) => /favicon\.ico|opthl-archive|net::ERR_ABORTED|status of 404 \(Not Found\)$/.test(e);
  for (const p of pages) {
    const { tab, errors } = await openTab(browser, p, 1440, 900, 'dark');
    try {
      await go(tab, `${BASE}/${p}`); await tab.bringToFront(); await settle(2500);
      const kit = await tab.evaluate(() => !!(window.UIKit && document.getElementById('uikTop')));
      const real = errors.filter((e) => !ignore(e));
      rows.push({ check: 'load', page: p, ok: kit && real.length === 0, kit, errors: real, ignored: errors.length - real.length });
      console.log(`${(kit && !real.length) ? 'PASS' : 'FAIL'} load ${p}${real.length ? ' · ' + real[0] : ''}`);
    } catch (e) { rows.push({ check: 'load', page: p, ok: false, fail: e.message.split('\n')[0] }); console.log('FAIL load', p, e.message.split('\n')[0]); }
    finally { await tab.close(); }
  }
  /* deep links open the right candle: ?symbol=&tf=&at= on the scanner, and a #chart= hash on home */
  const last = await fetch(`${BASE}/api/chart/candles?symbol=NIFTY&tf=5`).then((r) => r.json()).catch(() => null);
  const bars = last && (last.candles || last.bars || last.data) || [];
  const pick = bars.length > 20 ? bars[bars.length - 20] : null;
  const atS = pick ? Math.round((pick.time || pick.t || pick[0]) > 1e12 ? (pick.time || pick.t || pick[0]) / 1000 : (pick.time || pick.t || pick[0])) : null;
  for (const [label, url] of [['scanner ?symbol=&tf=&at=', `/iv-oi-ema.html?symbol=NIFTY&tf=5&at=${atS}`], ['home #chart= hash', `/home.html#chart=NIFTY&tf=5&at=${atS}`], ['chart-any ?symbol=&tf=&at=', `/chart-any.html?symbol=NIFTY&tf=5&at=${atS}`]]) {
    if (!atS) { rows.push({ check: 'deeplink', label, ok: null, why: 'no NIFTY 5m candles to aim at' }); console.log('SKIP deeplink', label); continue; }
    const { tab } = await openTab(browser, 'x', 1440, 900, 'dark');
    try {
      await go(tab, BASE + url); await tab.bringToFront(); await settle(5000);
      const f = await tab.evaluate(() => window.__uicFocus || window.__agChartFocus || null);
      const okk = !!(f && (f.barTime === atS || f.exact || Math.abs((f.barTime || 0) - atS) < 300));
      rows.push({ check: 'deeplink', label, ok: url.indexOf('chart-any') >= 0 && !f ? null : okk, at: atS, focus: f });
      console.log(`${okk ? 'PASS' : (url.indexOf('chart-any') >= 0 && !f ? 'INFO' : 'FAIL')} deeplink ${label} → ${f ? JSON.stringify({ s: f.symbol, tf: f.tf, bar: f.barTime, exact: f.exact }) : 'no focus hook'}`);
    } catch (e) { rows.push({ check: 'deeplink', label, ok: false, fail: e.message }); }
    finally { await tab.close(); }
  }
  /* badges + empty states + toast render for fixture states */
  const { tab } = await openTab(browser, 'x', 1440, 900, 'light');
  try {
    await go(tab, `${BASE}/home.html`); await tab.bringToFront(); await settle(2500);
    const r = await tab.evaluate(() => {
      const d = document.createElement('div');
      d.innerHTML = UIKit.badge('stale', UIKit.staleText(240000)) + UIKit.badge('unverified') + UIKit.badge('info_only') + UIKit.badge('paper') + UIKit.badge('no-such-kind', 'TYPO') + UIKit.scoreChip(null) + UIKit.statsChip({ n: 12, pf: null, win: null });
      document.body.appendChild(d);
      const t = [...d.children].map((x) => x.textContent);
      const empty = UIKit.empty ? UIKit.empty('closed') : '';
      const fmt = UIKit.fmt ? [UIKit.fmt.num(null), UIKit.fmt.pct(null), UIKit.fmt.rs(null), UIKit.fmt.pop(0.9993)] : [];
      UIKit.toast && UIKit.toast({ title: 'Fixture P1', body: 'test toast', priority: 'P1', timeout: 2000 });
      const toast = document.querySelector('.uik-toast');
      return { t, empty: empty.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), fmt, toast: !!toast, toastPos: toast ? getComputedStyle(toast.parentNode).top : null };
    });
    const want = ['STALE 4m', 'UNVERIFIED', 'INFO_ONLY', 'PAPER', 'TYPO', '—', 'n=12, PF —, win —'];
    const okB = want.every((w, i) => r.t[i] === w);
    rows.push({ check: 'badges', ok: okB, got: r.t }); console.log(`${okB ? 'PASS' : 'FAIL'} badges ${JSON.stringify(r.t)}`);
    const okF = r.fmt.length === 4 && r.fmt[0] === '—' && r.fmt[1] === '—' && r.fmt[2] === '—' && r.fmt[3] === '≥99%';
    rows.push({ check: 'null-format', ok: okF, got: r.fmt }); console.log(`${okF ? 'PASS' : 'FAIL'} null → — and PoP cap ${JSON.stringify(r.fmt)}`);
    rows.push({ check: 'empty-state', ok: /Market closed/.test(r.empty), got: r.empty }); console.log(`${/Market closed/.test(r.empty) ? 'PASS' : 'FAIL'} empty state "${r.empty.slice(0, 60)}"`);
    rows.push({ check: 'toast', ok: r.toast, pos: r.toastPos }); console.log(`${r.toast ? 'PASS' : 'FAIL'} toast renders (top ${r.toastPos})`);
  } catch (e) { rows.push({ check: 'fixtures', ok: false, fail: e.message }); console.log('FAIL fixtures', e.message); }
  finally { await tab.close(); }
  return rows;
}

async function main() {
  const [mode, ...names] = process.argv.slice(2);
  if (!/^(perf|a11y|smoke|all)$/.test(mode || '')) { console.error('usage: node test/ui-smoke-headless.js perf|a11y|smoke|all [page.html …]'); process.exit(2); }
  const pages = names.length ? names : v2Pages();
  const exe = BROWSERS.find((b) => { try { return fs.existsSync(b); } catch (_) { return false; } });
  if (!exe) { console.error('no Edge/Chrome found — set UI_BROWSER'); process.exit(2); }
  const puppeteer = require('puppeteer-core');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ui-smoke-'));
  const browser = await puppeteer.launch({ executablePath: exe, headless: 'new', userDataDir: profile, args: ['--no-first-run', '--disable-extensions'] });
  fs.mkdirSync(OUT, { recursive: true });
  let failed = 0;
  try {
    for (const m of mode === 'all' ? ['perf', 'a11y', 'smoke'] : [mode]) {
      console.log(`\n── ${m} (${pages.length} page(s)) ──`);
      const rows = m === 'perf' ? await perf(browser, pages) : m === 'a11y' ? await a11y(browser, pages) : await smoke(browser, pages);
      fs.writeFileSync(path.join(OUT, `${m}-${LABEL}.json`), JSON.stringify({ at: new Date().toISOString(), base: BASE, rows }, null, 1));
      if (m === 'smoke') failed += rows.filter((r) => r.ok === false).length;
      if (m === 'perf') {
        const ok = rows.filter((r) => r.fcp != null);
        const slow = ok.filter((r) => r.fcp >= 1500), heavy = ok.filter((r) => r.jsKB >= 300);
        console.log(`perf: ${ok.length} measured · FCP ≥ 1.5 s: ${slow.map((r) => r.page).join(', ') || 'none'} · JS ≥ 300 KB: ${heavy.map((r) => r.page + ' ' + r.jsKB).join(', ') || 'none'}`);
      }
      if (m === 'a11y') {
        const s = rows.filter((r) => r.score != null);
        console.log(`a11y: ${s.length} page×theme · below 90: ${s.filter((r) => r.score < 90).map((r) => r.page + '/' + r.theme + ' ' + r.score).join(', ') || 'none'}`);
      }
    }
  } finally { await browser.close(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {} }
  console.log(`\nwritten to ${OUT}`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
