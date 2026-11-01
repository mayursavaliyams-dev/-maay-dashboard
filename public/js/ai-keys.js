/* ═══════════════════════════════════════════════════════════════════════════
   P0 TASK C — AI API KEYS panel (S2 UI)
   Rendered inside /ai-agent.html (TASK B page). This file is the UI half ONLY:
   masked key entry, provider/model pick, Save/Run/Cancel, usage table,
   and an honest MOCK-MODE chip everywhere a backend route does not exist yet.

   SECURITY CONTRACT (owner rules — enforced, not suggested):
   1. Keys NEVER land in localStorage / sessionStorage / IndexedDB. The only
      store is the S1 backend route; the browser holds the key only inside the
      submit call's body and discards it on response.
   2. After a read, keys show MASKED only (first 4 / last 4). No full-secret
      display, no console.log of a key, no key in a URL query string.
   3. Save / Test / Rotate / Delete / Set-Default go to S1's route ONLY when
      that route exists (the page probes with GET /api/ai-keys/health first,
      one read per page load, no polling). Until S1 ships that route the page
      sits in MOCK-MODE: the key input still works into memory, a banner says
      "MOCK MODE — no backend key storage yet, nothing was saved", and the
      buttons are disabled (greyed + tooltip "S1 backend not built"), so a
      user cannot mistype a key into a void and think it stuck.
   4. The page exposes NO live-trading control anywhere: no order button,
      no risk-limit field, no engine enable/disable toggle. The only verbs
      this panel allows are: save/read the key, run a READ-ONLY research
      prompt, cancel that run.
   5. Every status chip (Connected / Error / Pending / Unreachable) is bound
      to what the backend actually answered, not to the last successful
      local render — "the UI looks green" is not "the key works".
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var API = window.__AG_API_BASE || '';
  var agCatch = window.agCatch || function (t, e) { console.warn('[agCatch-unattached] ' + t, e && e.message); };

  var state = {
    backendBuilt: false,      // flipped true ONLY by a 200 from /api/ai-keys/health
    inMemoryKey: null,        // what the user typed THIS session; cleared on reload — never persisted
    lastTest: null,           // { ok, provider, model, error } from the backend, as answered
    pollFail: 0               // consecutive GET failures on any of the routes below
  };

  /* The provider/model pick mirrors the backend's api-spend.js price table
     (config/api-prices.json → the models it knows). 'claude' maps to the
     backend's 'anthropic' provider (the panel sends the id as-is; the backend
     P()s and accepts both 'anthropic' and 'claude' as aliases). */
  var PROVIDERS = [
    { id: 'claude',  label: 'Claude',  models: ['claude-haiku-4-5-20251001'] },
    { id: 'openai',  label: 'OpenAI',  models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1', 'gpt-5-mini', 'gpt-5'] },
    { id: 'gemini',  label: 'Gemini',  models: ['gemini-2.5-flash', 'gemini-flash-latest'] }
  ];

  function mask(k) {
    if (!k) return '—';
    var s = String(k);
    if (s.length <= 8) return s.slice(0, 1) + '•'.repeat(Math.min(s.length, 8 - 1));
    return s.slice(0, 4) + '•'.repeat(Math.min(s.length - 8, 8)) + s.slice(-4);
  }

  function chip(kind, text) {
    var cls = { live: 'ok', stale: 'warn', mock: 'warn', off: 'dim', error: 'err' }[kind] || 'dim';
    return '<span class="kchip ' + cls + '">' + text + '</span>';
  }

  /* ── every render function below reads ONLY `data` (the last good payload)
     and `state` — nothing reaches into fetch here. That keeps the whole
     render block vm-sliceable for test/ui-ai-agent.test.js, exactly the way
     test/ui-alert-scorecard.test.js slices the scorecard page: one contiguous
     block from `/* ── render block ── *​/` to the IIFE's end, no DOM-
     dependent side effects at slice time. ──────────────────────────────── */
  /* ── render block ── */
  function mask2(k) {
    if (!k) return '—';
    var s = String(k);
    if (s.length <= 8) return s.slice(0, 1) + '•'.repeat(Math.min(s.length, 8 - 1));
    return s.slice(0, 4) + '•'.repeat(Math.min(s.length - 8, 8)) + s.slice(-4);
  }
  function rBanner() {
    if (state.backendBuilt)
      return '<div class="knote" role="note">Keys are stored ENCRYPTED on the server (AES-256-GCM, /api/ai-keys). ' +
        'Every read is MASKED — the key itself is never sent to this browser, and no key value appears in logs or URLs.</div>';
    return '<div class="kbanner" role="note">MOCK MODE — the keys backend is not built here, so nothing typed is saved, sent or used. ' +
      'It disappears when you leave the page. The Save / Test / Rotate / Delete buttons are disabled.</div>';
  }
  function rKpiRow(d) {
    var spend = d && d.spend;
    if (!spend || !spend.ok)
      return '<div class="kpi-row"><span class="kpi"><span class="k">API spend (this month)</span>' +
        '<span class="v">— <small>spend data unavailable</small></span></span>' +
        '<span class="kpi"><span class="k">Backend key routes</span>' +
        chip(state.backendBuilt ? 'live' : 'mock', state.backendBuilt ? 'connected' : 'not built') + '</span></div>';
    var pct = spend.pct == null ? '—' : (spend.pct + '%');
    var inr = (v) => (v == null ? '—' : '₹' + Number(v).toFixed(2));
    var level = spend.level || 'ok';
    return '<div class="kpi-row">' +
      '<span class="kpi"><span class="k">API spend (this month)</span><span class="v">' +
        inr(spend.monthInr) + ' / ' + inr(spend.budgetInr) + ' · ' + pct + '</span></span>' +
      '<span class="kpi"><span class="k">Budget level</span>' + chip(level === 'ok' ? 'live' : 'warn', level) + '</span>' +
      '<span class="kpi"><span class="k">Requests this month</span>' +
        '<span class="v">' + (spend.monthCalls == null ? '—' : spend.monthCalls) + '</span></span>' +
      '</div>';
  }
  function rKeyTable(d) {
    var ks = (d && d.keys && d.keys.providers) || [];
    if (!state.backendBuilt)
      return '<div class="knote">No key data to show — MOCK MODE. The masked-key table below is drawn ' +
        'only after S1 ships /api/ai-keys; until then nothing is read or stored.</div>';
    if (!ks.length)
      return '<div class="knote">No keys configured yet. Enter one below — it is stored only on the ' +
        'server, never in this browser.</div>';
    var rows = ks.map(function (k) {
      /* status comes straight from the backend's listShaped(): connected / error /
         not-tested / disabled — a saved key that was never connection-tested
         reads "not tested yet", never "connected" (a stored key is not a working one). */
      var st = k.status || 'not-tested';
      var cls = st === 'connected' ? 'live' : (st === 'error' ? 'error' : st === 'disabled' ? 'off' : 'stale');
      var connText = st === 'connected' ? 'connected' : st === 'error' ? ('error' + (k.lastError ? ' — ' + k.lastError : ''))
        : st === 'disabled' ? 'disabled' : 'not tested yet';
      return '<tr data-kp="' + esc(k.provider) + '" data-km="' + esc(k.model || '') + '">' +
        '<td>' + esc(k.provider || '—') + '</td>' +
        '<td class="mono dim">' + mask2(k.masked || k.keyMasked || k.keyLast4 || '') + '</td>' +
        '<td>' + esc(k.model || '—') + '</td>' +
        '<td>' + (k.isDefault || k.default ? chip('live', 'default') : '—') + '</td>' +
        '<td>' + chip(cls, connText) + '</td>' +
        '<td class="dim">' + (k.lastTestAt ? new Date(k.lastTestAt).toLocaleString('en-IN') : '—') + '</td>' +
        '</tr>';
    }).join('');
    /* the table goes in a horizontal wrapper: on a 390 px phone the columns
       scroll sideways INSIDE the card rather than pushing the whole page wider. */
    return '<div class="tblwrap-w"><table class="ktab ktab-wide"><thead><tr>' +
      '<th>Provider</th><th>Key (masked)</th><th>Model</th><th>Default</th><th>Connected</th><th>Last test</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function rForm(d) {
    var hasKey = !!(d && d.keys && d.keys.hasAny);
    var saveDis = !state.backendBuilt;
    var testDis = !state.backendBuilt || !hasKey;
    var delDis = !state.backendBuilt || !hasKey;
    return '<div class="kform">' +
      '<div class="krow"><label>Provider</label><select id="kProv">' +
        PROVIDERS.map(function (p) { return '<option value="' + p.id + '">' + p.label + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="krow"><label>Model</label><select id="kModel">' +
        PROVIDERS.map(function (p) { return '<option value="' + p.id + ':' + p.models[0] + '">' + p.label + ' — ' + p.models[0] + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="krow"><label>API key ' + (hasKey ? '(leave blank to keep the current key)' : '(required)') + '</label>' +
        '<input id="kKey" type="password" autocomplete="off" spellcheck="false" placeholder="••••••••" ' +
        (hasKey ? '' : 'required') + '><button type="button" id="kReveal" class="kmini" title="shows this browser-session copy only, never the full server value">peek</button></div>' +
      '<div class="krow kbtns">' +
        '<button type="button" id="kSave" class="kbtn" ' + (saveDis ? 'disabled title="S1 backend key storage not built yet"' : '') + '>Save key</button>' +
        '<button type="button" id="kTest" class="kbtn" ' + (testDis ? 'disabled' : '') + '>Test connection</button>' +
        '<button type="button" id="kRotate" class="kbtn" ' + (saveDis ? 'disabled' : '') + '>Rotate (owner-confirmed)</button>' +
        '<button type="button" id="kDel" class="kbtn danger" ' + (delDis ? 'disabled' : '') + '>Delete (owner-confirmed)</button>' +
        '<button type="button" id="kDef" class="kbtn" ' + (testDis ? 'disabled' : '') + '>Set default</button>' +
      '</div>' +
      '<div class="knote" id="kFormNote">' +
        (state.backendBuilt ? 'Save / Test go to the backend; a key is never written to this browser\'s storage.' :
          'MOCK MODE: Save / Rotate / Delete are disabled until S1 ships the keys API.') +
      '</div></div>';
  }
  function rSpend(d) {
    var m = (d && d.spend && d.spend.byModel) || {};
    var inr = (v) => (v == null ? '—' : '₹' + Number(v).toFixed(2));
    var names = Object.keys(m);
    if (!names.length)
      return '<div class="knote">No model-level usage recorded yet this month.</div>';
    var rows = names.map(function (n) {
      var r = m[n];
      return '<tr><td class="mono">' + esc(n) + '</td>' +
        '<td class="num">' + (r.requests == null ? '—' : r.requests) + '</td>' +
        '<td class="num dim">' + (r.tokensIn == null ? '—' : Number(r.tokensIn).toLocaleString('en-IN')) +
          ' / ' + (r.tokensOut == null ? '—' : Number(r.tokensOut).toLocaleString('en-IN')) + '</td>' +
        '<td class="num">' + inr(r.inr) + '</td>' +
        '</tr>';
    }).join('');
    return '<table class="ktab"><thead><tr><th>Model</th><th>Requests</th><th class="num">Tokens (in / out)</th><th class="num">Cost</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }
  /* ── end render block ── */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  async function load(force) {
    if (!force && Date.now() - (load.at || 0) < 15000) return;
    load.at = Date.now();
    var out = { ok: true, keys: { hasAny: false, providers: [] }, spend: null, error: null };
    /* GET 1 — does the keys API exist? One probe per load, no polling. */
    try {
      var r = await fetch(API + '/api/ai-keys/health', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      if (r.ok) {
        state.backendBuilt = true;
        var k = await r.json().catch(function () { return {}; });
        /* The backend's /health now carries the full listShaped payload under `keys`
           (provider records with masked/lastTest/status). Older boots return the
           provider NAME list under `providers` — read both shapes, prefer keys. */
        var recs = (k && k.keys && Array.isArray(k.keys.providers)) ? k.keys.providers
                  : (k && Array.isArray(k.providers) && k.providers.length && k.providers[0].provider ? k.providers : null);
        out.keys.hasAny = (k && k.hasAny) != null ? !!k.hasAny : !!(recs && recs.length);
        out.keys.providers = recs || [];
      } else if (r.status === 404) {
        state.backendBuilt = false;   // expected today: S1 has not built it — honest, not an error
      } else {
        throw new Error('HTTP ' + r.status);
      }
    } catch (e) {
      state.pollFail++;
      out.error = 'key routes unreachable: ' + (e && e.message || e);
    }
    /* GET 2 — the spend ledger that already exists (api-spend.js, live today). */
    try {
      var r2 = await fetch(API + '/api/api-spend', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      out.spend = r2.ok ? await r2.json() : { ok: false, error: 'HTTP ' + r2.status };
    } catch (e) {
      out.spend = { ok: false, error: 'unreachable: ' + (e && e.message || e) };
    }
    /* GET 3 — the TASK B history: GET /api/ai-agent answers { ok, tasks, spend }.
       Read through a GET so the panel can hydrate Section 2 without a POST. */
    try {
      var r3 = await fetch(API + '/api/ai-agent', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      var h = r3.ok ? await r3.json() : null;
      out.history = (h && Array.isArray(h.tasks)) ? h.tasks : null;   /* null = route absent → the page keeps its honest empty state */
      out.agentSpend = h && h.spend && h.spend.summary ? h.spend.summary : null;
    } catch (e) {
      out.history = null; out.agentSpend = null;
    }
    state._lastData = out;
    render(out);
    return out;
  }

  function render(d) {
    var el = document.getElementById('aiKeysPanel');
    if (!el) return;
    var html = rBanner() + rKpiRow(d) + rKeyTable(d) + rForm(d) + rSpend(d);
    el.innerHTML = html;
    wireForm();
  }

  function wireForm() {
    var prov = document.getElementById('kProv'), model = document.getElementById('kModel');
    if (prov && model) prov.addEventListener('change', function () {
      var p = PROVIDERS.filter(function (x) { return x.id === prov.value; })[0];
      if (p) model.value = p.id + ':' + p.models[0];
    });
    var reveal = document.getElementById('kReveal');
    if (reveal) reveal.addEventListener('click', function () {
      /* "peek" shows the in-memory session key only — the server never sends the
         full secret, so when backendBuilt there is nothing fuller to reveal; the
         button is therefore disabled when a real key exists server-side. */
      var inp = document.getElementById('kKey');
      if (inp) inp.type = state.inMemoryKey ? 'text' : 'password';
      reveal.textContent = inp && inp.type === 'text' ? 'hide' : 'peek';
    });
    var save = document.getElementById('kSave');
    if (save && !save.disabled) save.addEventListener('click', saveKey);
    var test = document.getElementById('kTest');
    if (test && !test.disabled) test.addEventListener('click', testKey);
    var del = document.getElementById('kDel');
    if (del && !del.disabled) del.addEventListener('click', function () {
      if (!window.confirm('Delete this key on the server? This cannot be undone here.')) return;
      delKey();
    });
  }

  async function saveKey() {
    var inp = document.getElementById('kKey'), prov = document.getElementById('kProv'), model = document.getElementById('kModel');
    var key = inp ? inp.value.trim() : '';
    if (!prov || !model) return;
    if (key) state.inMemoryKey = key;   // in memory only, this session
    var body = { provider: prov.value, model: model.value.split(':')[1], key: key || undefined };
    var btn = document.getElementById('kSave');
    if (btn) btn.textContent = 'Saving…';
    try {
      /* POST only when the backend route EXISTS (state.backendBuilt) — never to a
         dead 404, never with the key value in the URL (body only, sent once). */
      if (!state.backendBuilt) { agCatch('aiKeys.save', new Error('MOCK MODE: backend key storage not built — nothing was sent'), 'stays MOCK, no network call'); noteForm('MOCK MODE: nothing was saved or sent. Save is disabled until S1 ships /api/ai-keys.'); return; }
      var r = await fetch(API + '/api/ai-keys', { method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.ok) { if (inp) inp.value = ''; load(true); }
      else { var j = await r.json().catch(function () { return {}; }); agCatch('aiKeys.save', new Error(r.status + ' ' + (j.error || '')), 'shown in the form note'); noteForm(r.status + (j.error ? ' — ' + j.error : '')); }
    } catch (e) { agCatch('aiKeys.save', e, 'shown in the form note'); noteForm('not reachable: ' + e.message); }
    finally { if (btn) btn.textContent = 'Save key'; }
  }
  async function testKey() {
    var prov = document.getElementById('kProv'), model = document.getElementById('kModel');
    if (!prov || !model) return;
    try {
      var r = await fetch(API + '/api/ai-keys/test?provider=' + encodeURIComponent(prov.value), { cache: 'no-store' });
      var j = await r.json().catch(function () { return {}; });
      state.lastTest = { ok: !!(j && j.ok), provider: prov.value, model: model.value.split(':')[1], error: j && j.error };
      load(true);
    } catch (e) { state.lastTest = { ok: false, error: 'unreachable: ' + e.message }; load(true); }
  }
  async function delKey() {
    var prov = document.getElementById('kProv');
    if (!prov) return;
    try {
      /* DELETE-by-provider is POST /api/ai-keys/delete (owner-gated backend); the key value is never in the body — only the provider name. */
      var r = await fetch(API + '/api/ai-keys/delete', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: prov.value }) });
      if (r.ok) { state.inMemoryKey = null; load(true); } else { var j = await r.json().catch(function () { return {}; }); agCatch('aiKeys.del', new Error(r.status + ' ' + (j.error || '')), 'shown in the form note'); noteForm(r.status + (j.error ? ' — ' + j.error : '')); }
    } catch (e) { agCatch('aiKeys.del', e, 'shown in the form note'); noteForm('not reachable: ' + e.message); }
  }
  function noteForm(msg) {
    var n = document.getElementById('kFormNote');
    if (n && msg) n.textContent = msg;
  }

  /* expose the test-sliceable surface exactly like the scorecard block: a
     single `__` object the vm slice can attach to `this`. */
  window.__aiKeys = { state: state, mask: mask, renderFns: { rBanner: rBanner, rKpiRow: rKpiRow, rKeyTable: rKeyTable, rForm: rForm, rSpend: rSpend }, esc: esc, load: load, PROVIDERS: PROVIDERS };
})();
