// ==UserScript==
// @name         EF5X → Angel One chart (symbol search)
// @namespace    ef5x
// @version      1.0.0
// @description  Opens the contract named in #ef5x=<text> in the Angel One chart's symbol search. Only touches the symbol-search dialog. No network, no orders.
// @match        https://www.angelone.in/trade/tradeone/chart*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==
/*
 * EF5X (ANTIGRAVITY PRO) — owner request 2026-10-13, docs/253-ANGELONE-USERSCRIPT.md
 *
 * The dashboard's "↗ Broker" opens
 *     https://www.angelone.in/trade/tradeone/chart#ef5x=<URL-encoded contract text>
 * e.g. #ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00 , in ONE named tab ("angelone-chart"; later clicks
 * change only the hash = no reload). This script then, on load and on every hashchange:
 *   1. finds the TradingView chart (Angel One loads it in a same-origin iframe "tradingview_*"),
 *   2. opens its Symbol Search (the header search control),
 *   3. types the text, waits for results (max 5 s), clicks the row whose text matches exactly,
 *      else the first F&O row; retries once with ".00" stripped ("CE 280.00" -> "CE 280"),
 *   4. closes the search, clears the hash, shows a small toast.
 *
 * SAFETY (owner rules):
 *   - It clicks ONLY (a) the symbol-search control and (b) elements INSIDE the symbol-search dialog.
 *   - Every click is checked: never an element (or its button/link) whose text / aria-label / title /
 *     data-name says buy, sell, order, position, modify, exit, square off, trade.
 *   - No dialog found -> abort with a toast. No network calls (no fetch/XHR, @grant none), reads nothing
 *     outside the search dialog except to find it, never touches credentials or storage.
 *   - Every selector is in CONFIG below: if Angel One changes the page, fix it there.
 */
(function () {
  'use strict';

  /* ======================= CONFIG — fix selectors here ======================= */
  var CONFIG = {
    hashKey: 'ef5x',
    // where the TradingView chart lives (same-origin iframe); the top document is searched too
    chartFrames: ['iframe[id^="tradingview_"]', '#tv-module-chart-container iframe'],
    // the control that opens Symbol Search (TradingView header)
    searchButton: ['#header-toolbar-symbol-search', '[data-name="header-toolbar-symbol-search"]', '[data-name="symbol-search-button"]'],
    // the Symbol Search dialog and its parts
    dialog: ['[data-name="symbol-search-items-dialog"]', '[data-dialog-name="Symbol Search"]', '[data-name="symbol-search-dialog"]'],
    input: ['input[data-role="search"]', 'input[type="text"]', 'input'],
    row: ['[data-role="list-item"]', '[data-name="symbol-search-item"]', '[class*="itemRow"]'],
    rowText: ['[data-name="list-item-description"]', '[class*="description"]', '[class*="symbolDescription"]'],
    closeButton: ['[data-name="close"]', 'button[aria-label="Close"]', '[class*="close"]'],
    // a row counts as F&O when its text says so
    fnoRow: /\b(NFO|BFO|FNO|F&O|NSE[ _-]?FO|BSE[ _-]?FO|OPTIDX|OPTSTK|FUTIDX|FUTSTK|OPT|FUT|CE|PE)\b/i,
    // never click anything that says this
    forbidden: /\b(buy|sell|order|orders|position|positions|modify|exit|square\s*off|trade|place)\b/i,
    waitChartMs: 20000,
    waitDialogMs: 4000,
    waitResultsMs: 5000,
    settleMs: 350,
    toastMs: 5000
  };
  /* ========================================================================== */

  var running = false, pending = null;

  function readHash() {
    var h = String(location.hash || '').replace(/^#/, '');
    var m = new RegExp('(?:^|&)' + CONFIG.hashKey + '=([^&]*)').exec(h);
    if (!m) return null;
    try { return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim() || null; } catch (e) { toast('EF5X: bad link text — ' + e.message, false); return null; }
  }
  function clearHash() {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
  }

  function toast(msg, good) {
    var id = 'ef5x-toast';
    var old = document.getElementById(id);
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var el = document.createElement('div');
    el.id = id;
    el.setAttribute('role', 'status');
    el.textContent = msg;
    el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:min(92vw,420px);padding:10px 14px;border-radius:8px;'
      + 'font:13px/1.4 system-ui,Segoe UI,sans-serif;color:#fff;box-shadow:0 4px 18px rgba(0,0,0,.35);background:' + (good ? '#1d7a53' : '#8a5a00');
    (document.body || document.documentElement).appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, CONFIG.toastMs);
  }

  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function q(root, sels) { for (var i = 0; i < sels.length; i++) { var e = root && root.querySelector(sels[i]); if (e) return e; } return null; }
  function qa(root, sels) { for (var i = 0; i < sels.length; i++) { var l = root ? root.querySelectorAll(sels[i]) : []; if (l.length) return Array.prototype.slice.call(l); } return []; }
  async function waitFor(fn, ms) { var t0 = Date.now(); for (;;) { var v = fn(); if (v) return v; if (Date.now() - t0 >= ms) return null; await sleep(100); } }

  // documents to look in: chart iframes first (same-origin), then the top page
  function docs() {
    var out = [];
    var frames = qa(document, CONFIG.chartFrames);
    for (var i = 0; i < frames.length; i++) {
      try { var d = frames[i].contentDocument; if (d && d.body) out.push(d); } catch (e) { /* cross-origin frame: not ours to read */ }
    }
    out.push(document);
    return out;
  }
  function findIn(sels) { var ds = docs(); for (var i = 0; i < ds.length; i++) { var e = q(ds[i], sels); if (e) return e; } return null; }

  function label(el) {
    return [el.textContent || '', el.getAttribute && el.getAttribute('aria-label') || '', el.getAttribute && el.getAttribute('title') || '', el.getAttribute && el.getAttribute('data-name') || ''].join(' ');
  }
  // the click guard: refuse anything that is (or sits in a button/link that is) about orders
  function isForbidden(el, stopAt) {
    for (var n = el; n && n !== stopAt; n = n.parentElement) {
      var tag = (n.tagName || '').toLowerCase();
      if (tag === 'button' || tag === 'a' || (n.getAttribute && n.getAttribute('role') === 'button')) { if (CONFIG.forbidden.test(label(n))) return true; }
    }
    return CONFIG.forbidden.test((el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('data-name'))) || '');
  }
  function safeClick(el, scope) {
    if (!el) return false;
    if (scope && !scope.contains(el)) throw new Error('refused: element outside the symbol-search dialog');
    if (isForbidden(el, scope ? scope.parentElement : null)) throw new Error('refused: element looks like an order control');
    el.click();
    return true;
  }

  function setValue(input, text) {
    var win = input.ownerDocument.defaultView || window;
    var desc = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value');
    input.focus();
    if (desc && desc.set) desc.set.call(input, text); else input.value = text;
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
  }

  var norm = function (s) { return String(s || '').toUpperCase().replace(/\s+/g, ' ').trim(); };
  // "280.00" -> "280", "1342.50" -> "1342.5" (comparison + the second query only; the link keeps the exact text)
  var stripZeros = function (s) { return String(s).replace(/(\d+)\.(\d*?)0+\b/g, function (_, a, b) { return b ? a + '.' + b : a; }); };
  function variants(text) { var v = [text]; var s = stripZeros(text); if (s !== text) v.push(s); return v; }
  function rowText(row) { var t = q(row, CONFIG.rowText); return norm((t && t.textContent) || row.textContent); }
  // exact = the row's description (or a whole-word run of its text) equals the contract, with or without
  // the ".00" — "CE 280" never matches a "CE 2800" row
  function matches(row, text) {
    var rt = rowText(row), full = ' ' + norm(row.textContent) + ' ';
    var want = [norm(text), norm(stripZeros(text))];
    for (var i = 0; i < want.length; i++) {
      if (rt === want[i] || norm(stripZeros(rt)) === want[i]) return true;
      if (full.indexOf(' ' + want[i] + ' ') >= 0) return true;
    }
    return false;
  }

  async function openSearch() {
    var dlg = findIn(CONFIG.dialog);
    if (dlg) return dlg;
    var chartReady = await waitFor(function () { return findIn(CONFIG.searchButton); }, CONFIG.waitChartMs);
    if (!chartReady) return null;
    safeClick(chartReady, null);
    return waitFor(function () { return findIn(CONFIG.dialog); }, CONFIG.waitDialogMs);
  }
  function closeSearch(dlg) {
    if (!dlg || !dlg.isConnected) return;
    var c = q(dlg, CONFIG.closeButton);
    try { if (c) { safeClick(c, dlg); return; } } catch (e) { /* guard refused the close control: fall back to Escape */ }
    var input = q(dlg, CONFIG.input), win = dlg.ownerDocument.defaultView || window;
    (input || dlg).dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
  }

  async function runFor(text) {
    var dlg = await openSearch();
    if (!dlg) { toast('EF5X: symbol search not found — nothing clicked. Search by hand: ' + text, false); return false; }
    var input = q(dlg, CONFIG.input);
    if (!input) { toast('EF5X: search box not found — nothing clicked. Search by hand: ' + text, false); return false; }
    var firstFno = null, vs = variants(text);
    for (var i = 0; i < vs.length; i++) {
      setValue(input, vs[i]);
      var rows = await waitFor(function () { var r = qa(dlg, CONFIG.row); return r.length ? r : null; }, CONFIG.waitResultsMs);
      await sleep(CONFIG.settleMs);           // results stream in: read the settled list
      rows = qa(dlg, CONFIG.row);
      if (!rows || !rows.length) continue;
      for (var k = 0; k < rows.length; k++) {
        if (matches(rows[k], text)) {
          var target = q(rows[k], CONFIG.rowText) || rows[k];
          safeClick(target, dlg);
          await sleep(CONFIG.settleMs);
          closeSearch(dlg);
          clearHash();
          toast('EF5X: opened ' + text, true);
          return true;
        }
      }
      if (!firstFno) for (var j = 0; j < rows.length; j++) if (CONFIG.fnoRow.test(rows[j].textContent || '')) { firstFno = rows[j]; break; }
    }
    if (firstFno) {
      var shown = rowText(firstFno);
      safeClick(q(firstFno, CONFIG.rowText) || firstFno, dlg);
      await sleep(CONFIG.settleMs);
      closeSearch(dlg);
      clearHash();
      toast('EF5X: no exact match — opened the first F&O result: ' + shown + ' (wanted ' + text + ')', false);
      return true;
    }
    setValue(input, text);
    toast('EF5X: not found — pasted text, choose manually', false);
    return false;
  }

  async function run() {
    var text = readHash();
    if (!text) return;
    if (running) { pending = text; return; }
    running = true;
    try { await runFor(text); }
    catch (e) { toast('EF5X: stopped — ' + e.message, false); }
    finally {
      running = false;
      if (pending) { pending = null; run(); }
    }
  }

  window.addEventListener('hashchange', run);
  run();
  // for the README test page / headless test: the version and the pure helpers
  window.__ef5xAngel = { version: '1.0.0', variants: variants, stripZeros: stripZeros, norm: norm, CONFIG: CONFIG };
})();
