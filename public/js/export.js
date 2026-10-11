/* ═══════════════════════════════════════════════════════════════════════════
   ANTIGRAVITY — export any panel to CSV (opens in Excel).
   Owner, 06-10-2026: "apda bot koi pan panal no report excel ma csv file bannine avo joie".

   Loaded by rail.js, so every page that has the rail gets it; nothing to add per page.
   A "⬇ CSV" button sits bottom-right. Its menu lists:
     • every table on the page, as the page shows it right now (one CSV each),
     • "All tables" — every table in one CSV, one block per table,
     • the JSON the page itself received from /api/… (for panels drawn as cards or
       heat-maps instead of tables). Only responses the page already fetched are
       used; this script never calls an API on its own, so it cannot trigger anything.
   CSV is UTF-8 with a BOM (Excel then shows ₹, −, Gujarati correctly), comma
   separated, CRLF lines. Numbers printed like "16,723" or "−2.36%" are written
   as 16723 / -2.36% so Excel reads them as numbers. Read-only: no order code.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  /* agCatch (PERF-DEBT T23): no catch in this file is silent. agCatch(tag, e) counts the failure in
     window.agCatch.counts and console.warns it (first time, then at most once per 10 min per tag: the
     server.js _noteCatch pattern). agCatch(tag, e, why) counts it WITHOUT a console line, only for a
     failure that is expected and harmless; `why` says so in code and is kept with the count. */
  var agCatch = window.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null, warnedAt: 0 });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && (r.n === 1 || Date.now() - r.warnedAt >= 600000) && typeof console !== 'undefined') {
        r.warnedAt = Date.now(); console.warn('[caught] ' + tag + ': ' + r.last + ' (x' + r.n + ')');
      }
    };
    f.counts = {}; window.agCatch = f; return f;
  })();
  if (window.__agExport) return;
  window.__agExport = true;

  /* ── pure helpers (also used by the test) ────────────────────────────────── */
  var NUM_RE = /^([+\-]?)(\d{1,3}(?:,\d{2,3})+|\d+)(\.\d+)?(%)?$/;
  function cleanCell(s) {
    var t = String(s == null ? '' : s)
      .replace(/[▲▼⇅]/g, '')          // ▲ ▼ ⇅ sort arrows
      .replace(/−/g, '-')                         // Unicode minus → -
      .replace(/ /g, ' ')
      .replace(/\s*\n+\s*/g, ' / ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    var m = NUM_RE.exec(t);
    if (m) t = m[1] + m[2].replace(/,/g, '') + (m[3] || '') + (m[4] || '');
    return t;
  }
  function csvField(v) {
    var s = v == null ? '' : String(v);
    if (s.length > 1 && /^[=+\-@]/.test(s) && !/^[+\-]?\d/.test(s)) s = ' ' + s;   // Excel must not read "+/-" or "=..." as a formula
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(rows) {
    return rows.map(function (r) { return r.map(csvField).join(','); }).join('\r\n');
  }
  function flatten(obj, pre, out, depth) {
    out = out || {}; pre = pre || ''; depth = depth || 0;
    Object.keys(obj || {}).forEach(function (k) {
      var v = obj[k], key = pre ? pre + '.' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v) && depth < 2) flatten(v, key, out, depth + 1);
      else if (Array.isArray(v)) out[key] = v.every(function (x) { return x === null || typeof x !== 'object'; })
        ? v.join(' | ') : JSON.stringify(v);
      else if (v && typeof v === 'object') out[key] = JSON.stringify(v);
      else out[key] = v;
    });
    return out;
  }
  /* the biggest array of objects inside a JSON reply, with where it was found */
  function bestArray(data) {
    var best = null;
    (function walk(v, path, d) {
      if (d > 4 || v == null || typeof v !== 'object') return;
      if (Array.isArray(v)) {
        if (v.length && v.some(function (x) { return x && typeof x === 'object' && !Array.isArray(x); })) {
          if (!best || v.length > best.rows.length) best = { path: path || '(root)', rows: v };
        }
        v.slice(0, 50).forEach(function (x, i) { walk(x, path + '[' + i + ']', d + 1); });
        return;
      }
      Object.keys(v).forEach(function (k) { walk(v[k], path ? path + '.' + k : k, d + 1); });
    })(data, '', 0);
    return best;
  }
  function jsonToRows(data) {
    var b = bestArray(data);
    if (b) {
      var flat = b.rows.map(function (r) { return (r && typeof r === 'object') ? flatten(r) : { value: r }; });
      var cols = [];
      flat.forEach(function (r) { Object.keys(r).forEach(function (k) { if (cols.indexOf(k) < 0) cols.push(k); }); });
      return { note: b.path, rows: [cols].concat(flat.map(function (r) { return cols.map(function (c) { return r[c]; }); })) };
    }
    var f = flatten(data && typeof data === 'object' ? data : { value: data });
    return { note: 'fields', rows: [['field', 'value']].concat(Object.keys(f).map(function (k) { return [k, f[k]]; })) };
  }
  window.__agCsv = { cleanCell: cleanCell, csvField: csvField, toCsv: toCsv, jsonToRows: jsonToRows, flatten: flatten };

  /* ── remember the JSON the page itself fetched from /api/ ────────────────── */
  var API = {};                                   // path → { at, data }
  var origFetch = typeof window.fetch === 'function' ? window.fetch : null;
  /* a GET the page made before this script loaded can be read again on request — but never
     one whose name sounds like an action (restart, order, push, build …) */
  var ACTION_RE = /(restart|reset|push|order|place|build|write|trigger|run|start|stop|delete|remove|toggle|save|exec|kill|flatten|login|logout|auth|token|send|telegram|sync|import|upload|webhook|approve|cancel|exit|close-|square)/i;
  function seenApiPaths() {
    var out = [];
    try {
      performance.getEntriesByType('resource').forEach(function (e) {
        if (e.initiatorType !== 'fetch' && e.initiatorType !== 'xmlhttprequest') return;
        var u = new URL(e.name, location.href);
        if (u.origin !== location.origin || u.pathname.indexOf('/api/') !== 0) return;
        var k = u.pathname + u.search;
        if (!ACTION_RE.test(u.pathname) && out.indexOf(k) < 0) out.push(k);
      });
    } catch (e) { agCatch('export.seen-paths', e); }
    return out;
  }
  if (origFetch) {
    window.fetch = function (input, init) {
      var p = origFetch.apply(this, arguments);
      try {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        if (method === 'GET' && /\/api\//.test(url)) {
          p.then(function (res) {
            var ct = res.headers && res.headers.get && res.headers.get('content-type') || '';
            if (!res.ok || ct.indexOf('json') < 0) return;
            res.clone().json().then(function (data) {
              var u = new URL(url, location.href);
              API[u.pathname + u.search] = { at: new Date(), data: data };
              var keys = Object.keys(API);
              if (keys.length > 40) delete API[keys[0]];
            }).catch(function () {});
          }).catch(function () {});
        }
      } catch (e) { agCatch('export.fetch-tap', e); /* never break the page's own fetch */ }
      return p;
    };
  }

  /* ── reading tables off the page ─────────────────────────────────────────── */
  function visible(el) { return !!(el && (el.offsetParent || el.getClientRects().length)); }
  function tableName(t, i) {
    if (t.caption && t.caption.textContent.trim()) return t.caption.textContent.trim();
    var n = t.getAttribute('data-export-name') || t.getAttribute('aria-label');
    if (n) return n;
    var el = t, hops = 0;
    while (el && hops < 6) {                        // nearest heading above the table
      var prev = el.previousElementSibling;
      while (prev) {
        if (/^H[1-5]$/.test(prev.tagName) || /(^|\s)(title|hd|head|card-title|section-title)(\s|$)/.test(prev.className || '')) {
          var tx = prev.textContent.replace(/\s+/g, ' ').trim();
          if (tx) return tx.slice(0, 60);
        }
        var h = prev.querySelector && prev.querySelector('h1,h2,h3,h4,h5');
        if (h && h.textContent.trim() && prev.contains(h) && !prev.querySelector('table')) return h.textContent.replace(/\s+/g, ' ').trim().slice(0, 60);
        prev = prev.previousElementSibling;
      }
      el = el.parentElement; hops++;
    }
    return t.id || ('Table ' + (i + 1));
  }
  function cellText(c) {
    var x = c.cloneNode(true);
    x.querySelectorAll('.tsar, script, style, button.ag-noexport').forEach(function (n) { n.remove(); });
    return cleanCell(x.innerText != null && x.innerText !== '' ? x.innerText : x.textContent);
  }
  function tableRows(t) {
    var showOnlyVisible = visible(t), rows = [];
    Array.prototype.forEach.call(t.rows, function (tr) {
      if (tr.closest('table') !== t) return;       // skip rows of nested tables
      if (showOnlyVisible && !visible(tr)) return; // rows the page has filtered out
      var r = [];
      Array.prototype.forEach.call(tr.cells, function (c) {
        r.push(cellText(c));
        for (var k = 1; k < (c.colSpan || 1); k++) r.push('');
      });
      if (r.some(function (v) { return v !== ''; })) rows.push(r);
    });
    return rows;
  }
  function tables() {
    return Array.prototype.filter.call(document.querySelectorAll('table'), function (t) {
      return !t.closest('#ag-exp-menu') && !t.parentElement.closest('table') && t.rows.length;
    });
  }

  /* ── download ────────────────────────────────────────────────────────────── */
  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }
  function slug(s) { return String(s).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'data'; }
  function page() { return slug((location.pathname.split('/').pop() || 'dashboard').replace(/\.html$/, '')); }
  function download(name, rows, title) {
    var head = [['Antigravity', title || name], ['Page', location.pathname], ['Exported', new Date().toLocaleString('en-IN')], []];
    var blob = new Blob(['﻿' + toCsv(head.concat(rows)) + '\r\n'], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = page() + '_' + slug(name) + '_' + stamp() + '.csv';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  /* read-only peek used by the test page and for support: what the menu would offer */
  window.__agCsv.snapshot = function () {
    return {
      tables: tables().map(function (t, i) { var r = tableRows(t); return { name: tableName(t, i), visible: visible(t), rows: r.length, head: r[0], first: r[1] }; }),
      api: Object.keys(API).map(function (k) { var c = jsonToRows(API[k].data); return { path: k, rows: c.rows.length - 1, from: c.note, cols: c.rows[0] }; }),
      readable: seenApiPaths().filter(function (k) { return !API[k]; })
    };
  };
  window.__agCsv.tableCsv = function (i) { return toCsv(tableRows(tables()[i])); };

  /* ── button + menu ───────────────────────────────────────────────────────── */
  function injectCss() {
    var css = document.createElement('style');
    css.textContent =
      '#ag-exp-btn{position:fixed;right:16px;bottom:16px;z-index:2147483000;background:#1f6feb;color:#fff;border:0;border-radius:18px;'
      + 'padding:7px 14px;font:600 13px system-ui,Segoe UI,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);cursor:pointer;opacity:.9}'
      + '#ag-exp-btn:hover{opacity:1}'
      + '#ag-exp-menu{position:fixed;right:16px;bottom:58px;z-index:2147483001;width:min(380px,calc(100vw - 32px));max-height:60vh;overflow:auto;'
      + 'background:#111827;color:#e5e7eb;border:1px solid #374151;border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.5);font:13px system-ui,Segoe UI,sans-serif}'
      + '#ag-exp-menu .h{padding:9px 12px;font-weight:700;border-bottom:1px solid #374151}'
      + '#ag-exp-menu .s{padding:6px 12px 2px;color:#9ca3af;font-size:11px;text-transform:uppercase;letter-spacing:.05em}'
      + '#ag-exp-menu button{display:flex;justify-content:space-between;gap:10px;width:100%;text-align:left;background:none;border:0;color:inherit;'
      + 'padding:7px 12px;font:inherit;cursor:pointer}'
      + '#ag-exp-menu button:hover{background:#1f2937}#ag-exp-menu button i{color:#9ca3af;font-style:normal;white-space:nowrap}'
      + '#ag-exp-menu .e{padding:10px 12px;color:#9ca3af}'
      + '.ag-exp-hl{outline:2px solid #1f6feb!important;outline-offset:2px}'
      + '@media print{#ag-exp-btn,#ag-exp-menu{display:none!important}}';
    document.head.appendChild(css);
  }
  var hl = null;
  function highlight(t) { if (hl) hl.classList.remove('ag-exp-hl'); hl = t; if (t) t.classList.add('ag-exp-hl'); }
  function item(menu, label, meta, onClick, onHover) {
    var b = document.createElement('button'); b.type = 'button';
    var s = document.createElement('span'); s.textContent = label;
    var i = document.createElement('i'); i.textContent = meta;
    b.appendChild(s); b.appendChild(i);
    b.addEventListener('click', function () { onClick(); closeMenu(); });
    if (onHover) { b.addEventListener('mouseenter', onHover); b.addEventListener('mouseleave', function () { highlight(null); }); }
    menu.appendChild(b);
  }
  function section(menu, text) { var d = document.createElement('div'); d.className = 's'; d.textContent = text; menu.appendChild(d); }
  function alertBox(msg) { var d = document.createElement('div'); d.className = 'e'; d.textContent = msg; d.id = 'ag-exp-menu'; document.body.appendChild(d); setTimeout(closeMenu, 4000); }
  function closeMenu() { var m = document.getElementById('ag-exp-menu'); if (m) m.remove(); highlight(null); }
  function openMenu() {
    closeMenu();
    var menu = document.createElement('div'); menu.id = 'ag-exp-menu';
    var h = document.createElement('div'); h.className = 'h'; h.textContent = 'Export to CSV (opens in Excel)'; menu.appendChild(h);
    var ts = tables(), any = false;
    ts.sort(function (a, b) { return (visible(b) ? 1 : 0) - (visible(a) ? 1 : 0); });   // what is on screen first
    if (ts.length) {
      section(menu, 'Tables on this page');
      if (ts.length > 1) item(menu, 'All tables (one file)', ts.length + ' tables', function () {
        var rows = [];
        ts.forEach(function (t, i) { rows.push(['## ' + tableName(t, i)]); rows = rows.concat(tableRows(t)); rows.push([]); });
        download('all-tables', rows, 'All tables');
      });
      ts.forEach(function (t, i) {
        var name = tableName(t, i), n = Math.max(0, tableRows(t).length - (t.tHead ? t.tHead.rows.length : 1));
        item(menu, name + (visible(t) ? '' : ' (other tab)'), n + ' rows', function () { download(name, tableRows(t), name); },
          function () { if (visible(t)) { highlight(t); t.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } });
      });
      any = true;
    }
    var keys = Object.keys(API), extra = seenApiPaths().filter(function (k) { return !API[k]; });
    if (keys.length || extra.length) {
      section(menu, 'Data the page loaded (API)');
      keys.slice().reverse().forEach(function (k) {
        var e = API[k], conv = jsonToRows(e.data);
        item(menu, k.replace(/^\/api\//, '').slice(0, 48), (conv.rows.length - 1) + ' rows · ' + e.at.toLocaleTimeString('en-IN'),
          function () { download(k.replace(/^\/api\//, 'api-'), conv.rows, k + ' → ' + conv.note); });
      });
      extra.forEach(function (k) {
        item(menu, k.replace(/^\/api\//, '').slice(0, 48), 'read now', function () {
          (origFetch || window.fetch).call(window, k, { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (data) { var conv = jsonToRows(data); download(k.replace(/^\/api\//, 'api-'), conv.rows, k + ' → ' + conv.note); })
            .catch(function (e) { alertBox('Could not read ' + k + ': ' + e.message); });
        });
      });
      any = true;
    }
    if (!any) { var d = document.createElement('div'); d.className = 'e'; d.textContent = 'Nothing to export yet — no table on this page and no data received since it opened. Wait for the next refresh and try again.'; menu.appendChild(d); }
    document.body.appendChild(menu);
  }
  function init() {
    if (document.getElementById('ag-exp-btn')) return;
    injectCss();
    var b = document.createElement('button');
    b.id = 'ag-exp-btn'; b.type = 'button'; b.textContent = '⬇ CSV'; b.title = 'Export this panel to CSV (Excel)';
    b.addEventListener('click', function (e) { e.stopPropagation(); document.getElementById('ag-exp-menu') ? closeMenu() : openMenu(); });
    document.body.appendChild(b);
    document.addEventListener('click', function (e) { var m = document.getElementById('ag-exp-menu'); if (m && !m.contains(e.target) && e.target !== b) closeMenu(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
