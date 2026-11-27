/* ═══════════════════════════════════════════════════════════════════════════
   export-kit.js — one Export button on every panel (owner 27-11-2026: "badha na data
   import / export thava joie, PDF wise").

   Loaded once by rail.js. A small ⤓ button (bottom-right) opens a menu:
     • PDF   — the browser's print dialog with a print layout (rail, ticker and
               this button hidden; tables unclipped). "Save as PDF" in that dialog.
     • CSV   — every visible table on the page, one entry each (Excel-ready, UTF-8 with
               BOM so Gujarati shows). News chips and buttons are left out of the cells.
     • JSON  — the same table as an array of {column: value} rows.
   Reads only what is already on screen: no fetch, no write to the server.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.agExport || location.pathname === '/hub.html' || document.documentElement.hasAttribute('data-retired')) return;

  function css() {
    var s = document.createElement('style'); s.id = 'ag-export-css';
    s.textContent =
      '.ag-export{position:fixed;right:14px;bottom:14px;z-index:9000;font:12px/1.4 var(--font-ui,system-ui,sans-serif)}' +
      '.ag-export>button{width:34px;height:34px;border-radius:50%;border:1px solid var(--line,#8886);background:var(--panel,#fff);color:var(--text,#111);cursor:pointer;font-size:16px;box-shadow:0 2px 8px #0003}' +
      '.ag-export>button:focus-visible,.ag-export-menu button:focus-visible{outline:2px solid var(--info,#2563eb);outline-offset:2px}' +
      '.ag-export-menu{position:absolute;right:0;bottom:42px;min-width:230px;max-width:min(360px,90vw);max-height:60vh;overflow:auto;background:var(--panel,#fff);color:var(--text,#111);border:1px solid var(--line,#8886);border-radius:8px;box-shadow:0 6px 24px #0004;padding:6px}' +
      '.ag-export-menu b{display:block;padding:4px 8px;color:var(--muted,#777);font-size:11px}' +
      '.ag-export-menu button{display:block;width:100%;text-align:left;background:none;border:0;color:inherit;padding:6px 8px;border-radius:6px;cursor:pointer;font:inherit}' +
      '.ag-export-menu button:hover{background:var(--surface-2,#0001)}' +
      '@media print{.agrail,.agtk,.agrail-open-btn,.ag-export,.ag-news{display:none!important}body{padding:0!important;margin:0!important}' +
      '*{overflow:visible!important;max-height:none!important}table{page-break-inside:auto}tr{page-break-inside:avoid}}';
    document.head.appendChild(s);
  }

  function visibleTables() {
    var out = [], ts = document.querySelectorAll('table');
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i]; if (!t.offsetParent && getComputedStyle(t).position !== 'fixed') continue;
      if (t.querySelectorAll('tr').length < 2) continue;
      out.push({ t: t, name: titleOf(t, out.length + 1) });
    }
    return out;
  }
  function titleOf(t, n) {
    if (t.caption && t.caption.textContent.trim()) return t.caption.textContent.trim().slice(0, 60);
    var el = t;
    for (var hop = 0; el && hop < 12; hop++) {
      var p = el.previousElementSibling;
      while (p) { if (/^H[1-4]$/.test(p.tagName) && p.textContent.trim()) return p.textContent.trim().slice(0, 60); var h = p.querySelector && p.querySelector('h1,h2,h3,h4'); if (h && h.textContent.trim()) return h.textContent.trim().slice(0, 60); p = p.previousElementSibling; }
      el = el.parentElement;
    }
    return 'Table ' + n;
  }
  function cellText(c) {
    var k = c.cloneNode(true), junk = k.querySelectorAll('[data-agnews],button,script,style,svg');
    for (var i = 0; i < junk.length; i++) junk[i].parentNode.removeChild(junk[i]);
    return (k.innerText || k.textContent || '').replace(/\s+/g, ' ').trim();
  }
  function matrix(t) {
    var rows = [], trs = t.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) { var cs = trs[i].children, r = []; for (var j = 0; j < cs.length; j++) r.push(cellText(cs[j])); if (r.join('').length) rows.push(r); }
    return rows;
  }
  function fileBase() {
    var n = (document.title || location.pathname).replace(/[^\w઀-૿ -]+/g, ' ').trim().replace(/\s+/g, '-').slice(0, 40) || 'page';
    var d = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 16).replace(/[-:T]/g, '');
    return n + '-' + d;
  }
  function save(name, text, type) {
    var b = new Blob([text], { type: type }), a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.parentNode.removeChild(a); }, 1000);
  }
  function csv(t, name) {
    var q = function (v) { return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    save(fileBase() + '-' + name.replace(/[^\w઀-૿]+/g, '-').slice(0, 30) + '.csv', '﻿' + matrix(t).map(function (r) { return r.map(q).join(','); }).join('\r\n'), 'text/csv;charset=utf-8');
  }
  function json(t, name) {
    var m = matrix(t), head = m.shift() || [];
    var rows = m.map(function (r) { var o = {}; r.forEach(function (v, i) { o[head[i] || 'col' + (i + 1)] = v; }); return o; });
    save(fileBase() + '-' + name.replace(/[^\w઀-૿]+/g, '-').slice(0, 30) + '.json', JSON.stringify({ page: location.pathname, title: name, exportedAt: new Date().toISOString(), rows: rows }, null, 1), 'application/json');
  }

  function build() {
    css();
    var box = document.createElement('div'); box.className = 'ag-export';
    box.innerHTML = '<button type="button" aria-haspopup="menu" aria-expanded="false" title="Export: PDF · CSV · JSON">⤓</button>';
    document.body.appendChild(box);
    var btn = box.firstChild, menu = null;
    function close() { if (menu) { menu.parentNode.removeChild(menu); menu = null; btn.setAttribute('aria-expanded', 'false'); } }
    btn.addEventListener('click', function (e) {
      e.stopPropagation(); if (menu) return close();
      var ts = visibleTables();
      menu = document.createElement('div'); menu.className = 'ag-export-menu'; menu.setAttribute('role', 'menu');
      var h = '<b>Export આ page</b><button type="button" data-a="pdf">🖨 PDF (print → Save as PDF)</button>';
      if (ts.length) {
        h += '<b>CSV (Excel)</b>' + ts.map(function (x, i) { return '<button type="button" data-a="csv" data-i="' + i + '">📄 ' + x.name.replace(/[<>&]/g, '') + '</button>'; }).join('');
        h += '<b>JSON</b>' + ts.map(function (x, i) { return '<button type="button" data-a="json" data-i="' + i + '">{ } ' + x.name.replace(/[<>&]/g, '') + '</button>'; }).join('');
      } else h += '<b>આ page પર ટેબલ નથી — ફક્ત PDF</b>';
      menu.innerHTML = h; box.appendChild(menu); btn.setAttribute('aria-expanded', 'true');
      menu.addEventListener('click', function (ev) {
        var b = ev.target.closest('button'); if (!b) return; var a = b.getAttribute('data-a'), x = ts[+b.getAttribute('data-i')];
        close();
        if (a === 'pdf') setTimeout(function () { window.print(); }, 50);
        else if (a === 'csv' && x) csv(x.t, x.name);
        else if (a === 'json' && x) json(x.t, x.name);
      });
    });
    document.addEventListener('click', close);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  }
  window.agExport = { tables: visibleTables, matrix: matrix };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
