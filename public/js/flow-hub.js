/* flow-hub.js — opens one chain in the hub frame: /hub.html?flow=<id> (owner 29-11 Bot Builder).
   id "p:<preset>" = a ready-made chain (/js/flow-presets.js), any other id = a chain the owner saved (/api/flows).
   Tabs are numbered in chain order (1 ▸ 2 ▸ 3), "Next ▶" walks the chain, and a LINKED chain shows one stock box:
   every page opens with ?q=<SYMBOL> (thinkorswim / TWS link-group idea). hub.js steps aside when ?flow= is present. */
(function () {
  'use strict';
  var params = new URLSearchParams(location.search), fid = params.get('flow');
  if (!fid) return;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var SYM_RE = /^[A-Z][A-Z0-9&-]{0,19}$/;
  var agc = function (tag, e, why) { if (window.agCatch) window.agCatch(tag, e, why); };
  function note(t) { $('hubNote').hidden = false; $('hubNote').innerHTML = t; }
  function pageOf(h) { var D = window.agRailData; var p = D && D.pages.filter(function (x) { return x.h === h; })[0]; return p || { h: h, i: '•', t: h.replace(/^\/|\.html$/g, '') }; }
  function size() { var top = $('hubFrame').getBoundingClientRect().top; $('hubFrame').style.height = Math.max(320, window.innerHeight - top) + 'px'; }

  function start(flow) {
    if (!flow) { note('આ chain મળી નથી · chain not found — <a href="/flows.html">Bot Builder</a>'); return; }
    document.title = flow.name + ' | Chain';
    $('hubTitle').innerHTML = '<i>' + esc(flow.icon || '🔗') + '</i>' + esc(flow.name);
    var pages = flow.pages.map(pageOf), cur = 0;
    var symKey = 'ag-flow-sym:' + fid, sym = params.get('q') || '';
    if (!sym) { try { sym = sessionStorage.getItem(symKey) || ''; } catch (e) { sym = ''; agc('flow-hub.sym.get', e, 'storage blocked: no remembered linked stock'); } }
    sym = String(sym).toUpperCase(); if (!SYM_RE.test(sym)) sym = '';
    var bar = $('hubTabs').parentNode;
    if (flow.linked) {
      var box = document.createElement('form'); box.className = 'flowsym'; box.autocomplete = 'off';
      box.innerHTML = '<label>🔗 Linked stock <input id="flowSym" maxlength="20" placeholder="SBIN" value="' + esc(sym) + '" aria-label="Stock for every page of this chain"></label><button type="submit" class="open">Apply</button>';
      bar.insertBefore(box, $('hubOpen'));
      box.addEventListener('submit', function (e) { e.preventDefault(); var v = $('flowSym').value.trim().toUpperCase(); sym = SYM_RE.test(v) ? v : ''; try { sessionStorage.setItem(symKey, sym); } catch (x) { agc('flow-hub.sym.set', x, 'storage blocked: linked stock kept for this view only'); } show(cur); });
    }
    var next = document.createElement('button'); next.type = 'button'; next.className = 'open'; next.id = 'flowNext';
    bar.insertBefore(next, $('hubOpen'));
    next.addEventListener('click', function () { show(Math.min(pages.length - 1, cur + 1)); });
    var edit = document.createElement('a'); edit.className = 'open'; edit.href = '/flows.html' + (flow.preset ? '#presets' : '#mine'); edit.textContent = '✎ Bot Builder';
    bar.appendChild(edit);
    function url(p) { return flow.linked && sym ? p.h + '?q=' + encodeURIComponent(sym) : p.h; }
    function show(i) {
      cur = i; var p = pages[i], u = url(p);
      $('hubFrame').src = u; $('hubOpen').href = u;
      [].forEach.call($('hubTabs').querySelectorAll('.tab'), function (b, k) { var on = k === i; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
      next.disabled = i >= pages.length - 1; next.textContent = i >= pages.length - 1 ? 'End of chain' : 'Next ▶ ' + pages[i + 1].t;
      var q = new URL(location.href); q.searchParams.set('step', String(i + 1)); if (sym) q.searchParams.set('q', sym); else q.searchParams.delete('q'); history.replaceState(null, '', q);
      size();
    }
    $('hubTabs').innerHTML = pages.map(function (p, k) { return '<button type="button" class="tab" role="tab" data-k="' + k + '" title="' + esc(p.s || p.t) + '">' + (k + 1) + '. ' + p.i + ' ' + esc(p.t) + '</button>' + (k < pages.length - 1 ? '<span class="flowarr" aria-hidden="true">▸</span>' : ''); }).join('');
    $('hubTabs').addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('.tab'); if (b) show(Number(b.getAttribute('data-k'))); });
    window.addEventListener('resize', size);
    var st = Number(params.get('step')); show(st >= 1 && st <= pages.length ? st - 1 : 0);
  }

  if (fid === 'p:try') { var tf = null; try { tf = JSON.parse(sessionStorage.getItem('ag-flow-try') || 'null'); } catch (e) { tf = null; agc('flow-hub.try', e, 'unsaved chain unreadable: chain not found shown'); } start(tf); }   // Bot Builder 'Try without saving'
  else if (/^p:/.test(fid)) start(window.agFlowPresets && window.agFlowPresets.byId(fid));
  else fetch('/api/flows', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function (e) { agc('flow-hub.fetch', e, 'chains not reachable: chain not found shown'); return null; })
    .then(function (j) { start(j && j.flows ? j.flows.filter(function (f) { return f.id === fid; })[0] : null); });
})();
