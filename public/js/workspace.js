(function () {
  'use strict';
  if (window.__agWorkspace) return;
  window.__agWorkspace = true;
  const root = document.documentElement;
  if (!root.dataset.theme) root.dataset.theme = 'light';
  if (document.body.classList.contains('dashboard-page') || /\/login\.html$/.test(location.pathname)) return;
  document.body.classList.add('workspace-page');
  const catalog = Array.isArray(window.agWorkspaceCatalog) ? window.agWorkspaceCatalog : [];
  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const iconPaths = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    chart: '<path d="M4 3v17h17M7 14l4-5 4 3 6-8"/>',
    wallet: '<path d="M20 8V5a2 2 0 0 0-2-2H6a3 3 0 0 0 0 6h14v11H6a3 3 0 0 1-3-3V6M20 12h-5v5h5"/>',
    layers: '<path d="m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    scan: '<path d="M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5M3 12h18M8 8v8M16 8v8"/>',
    news: '<path d="M5 3h16v16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8h2V3ZM8 7h9M8 11h9M8 15h4M15 15h2M5 8v10"/>',
    pulse: '<path d="M2 12h5l3-8 4 16 3-8h5"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 8 4 4-4 4M13 16h4"/>',
    bot: '<rect x="4" y="7" width="16" height="14" rx="3"/><path d="M12 3v4M2 12v5M22 12v5M8 17h8M8 12h.01M16 12h.01"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
    arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    book: '<path d="M12 5v16M12 5C7 2 3 3 3 3v16s4-1 9 2c5-3 9-2 9-2V3s-4-1-9 2Z"/>',
  };
  const icon = name => '<svg class="ws-icon" viewBox="0 0 24 24" aria-hidden="true">' + (iconPaths[name] || iconPaths.grid) + '</svg>';
  const groupIcons = { live: 'pulse', stock: 'chart', options: 'layers', charts: 'chart', engines: 'bot', data: 'pulse', research: 'scan', learn: 'book', old: 'terminal' };
  const groupNames = { live: 'Workspace', stock: 'Stocks', options: 'Options', charts: 'Charts', engines: 'Engines', data: 'Data', research: 'Research', learn: 'Guide', old: 'Archive' };
  let header, dialog, timer = null, loading = false;
  const path = location.pathname === '/' ? '/dashboard.html' : location.pathname;
  const current = catalog.find(p => p.h === path + location.search) || catalog.find(p => p.h.split('?')[0] === path);
  const title = current ? current.t.replace(/\s*\(old\)$/i, '') : document.title.split(/[·|—]/)[0].trim();

  function tools() {
    if (!catalog.length) return;
    dialog = document.createElement('dialog'); dialog.className = 'ws-tools-dialog'; dialog.id = 'workspaceTools';
    dialog.setAttribute('aria-labelledby', 'workspaceToolsTitle');
    dialog.innerHTML = '<div class="ws-tools-head"><h2 id="workspaceToolsTitle">Workspace tools</h2><button class="ws-tools-close" type="button" aria-label="Close tools">' + icon('close') + '</button></div><label for="workspaceToolSearch" style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">Search workspace tools</label><input class="ws-tools-input" id="workspaceToolSearch" type="search" placeholder="Find a scanner, chart, strategy, or tool…"><div class="ws-tools-grid">' + catalog.map(p => '<a class="ws-tool-link" href="' + escape(p.h) + '">' + icon(groupIcons[p.k]) + '<span>' + escape(p.t) + '<small>' + escape(groupNames[p.k] || 'Workspace') + '</small></span></a>').join('') + '</div><div class="ws-tools-empty" hidden>No matching tools.</div><div class="ws-tools-foot"><span>Open any tool in your workspace</span><span class="ws-tools-count">' + catalog.length + ' tools</span></div>';
    document.body.appendChild(dialog);
    dialog.querySelector('.ws-tools-close').addEventListener('click', () => dialog.close());
    dialog.querySelector('input').addEventListener('input', e => {
      const q = e.target.value.trim().toLowerCase(); let count = 0;
      dialog.querySelectorAll('.ws-tool-link').forEach(a => { a.hidden = !a.textContent.toLowerCase().includes(q); if (!a.hidden) count++; });
      dialog.querySelector('.ws-tools-empty').hidden = count > 0;
      dialog.querySelector('.ws-tools-count').textContent = count + ' tools';
    });
    dialog.addEventListener('click', e => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close(); } });
  }
  function openTools() { if (!dialog) return; dialog.showModal(); dialog.querySelector('input').focus(); }
  function nav() {
    const n = document.getElementById('agrailNav'); if (!n || !catalog.length) return;
    const primary = [
      ['/dashboard.html', 'Overview', 'grid'], ['/trade.html', 'Positions & trades', 'wallet'],
      ['/option-chains.html', 'Option chains', 'layers'], ['/opt-watch.html', 'Contract watchlist', 'eye'],
      ['/orb-scanner.html', 'Scanners', 'scan'], ['/chart-any.html', 'Charts', 'chart'],
      ['/news-panel.html', 'Market news', 'news'], ['/data-panel.html', 'Data health', 'pulse'],
      ['/agents.html', 'AI agents', 'bot'], ['/dashboard-advanced.html', 'Advanced workspace', 'terminal']
    ];
    let html = '<div class="ws-nav-heading">WORKSPACE</div>';
    const link = (href, text, glyph, on) => '<a href="' + escape(href) + '"' + (on ? ' class="on" aria-current="page"' : '') + ' title="' + escape(text) + '"><i>' + icon(glyph) + '</i><span>' + escape(text) + '</span></a>';
    primary.forEach((p, i) => {
      if (i === 6) {
        if (current && !primary.some(p => p[0] === current.h.split('?')[0])) html += link(current.h, title, groupIcons[current.k], true);
        html += '<div class="ws-nav-heading monitor">MONITOR</div>';
      }
      if (catalog.some(c => c.h === p[0])) html += link(p[0], p[1], p[2], path === p[0]);
    });
    html += '<button class="ws-all-tools" type="button" id="workspaceAllTools">' + icon('grid') + 'All tools<span>' + catalog.length + '</span></button>';
    n.innerHTML = html;
    n.querySelector('#workspaceAllTools').addEventListener('click', openTools);
    const rail = n.closest('aside');
    rail.querySelector('.agrail-logo').textContent = 'Λ';
    rail.querySelector('.agrail-name').innerHTML = 'antigravity <b>PRO</b>';
    const footer = document.createElement('div'); footer.className = 'ws-rail-footer';
    footer.innerHTML = '<strong>One connected workspace.</strong><span>Markets, strategies, and positions<br>with their sources in sight.</span><a href="/help.html">Workspace guide ' + icon('arrow') + '</a>';
    rail.appendChild(footer);
  }
  function buildHeader() {
    if (!catalog.length) return;
    window.__agWorkspaceHeaderHeight = 74;
    root.style.setProperty('--workspace-offset', '104px');
    header = document.createElement('header'); header.className = 'ws-topbar'; header.id = 'workspaceTopbar';
    header.innerHTML = '<div class="ws-breadcrumb"><span class="ws-root">Workspace</span><span class="sep">/</span><span class="ws-section">' + escape(groupNames[current && current.k] || 'Workspace') + '</span><span class="sep ws-section">/</span><b>' + escape(title) + '</b></div><div class="ws-top-actions"><button class="ws-search-btn" type="button" aria-label="Find workspace tools">' + icon('search') + '<span>Find a tool</span><kbd>Ctrl K</kbd></button><span class="ws-state" id="workspaceSession"><i></i>Connecting</span><span class="ws-order-mode" id="workspaceMode">MODE —</span><time class="ws-clock" id="workspaceClock"></time><span class="ws-avatar" aria-label="Antigravity workspace">AG</span></div>';
    document.body.insertBefore(header, document.body.firstChild);
    header.querySelector('.ws-search-btn').addEventListener('click', openTools);
    const updateOffset = () => {
      const left = parseFloat(document.body.style.paddingLeft) || 0;
      header.style.left = left + 'px';
      const strip = document.getElementById('agtk-js');
      if (!strip) document.body.style.paddingTop = '74px';
    };
    updateOffset();
    window.addEventListener('resize', updateOffset);
    document.addEventListener('fullscreenchange', updateOffset);
    const observer = new MutationObserver(updateOffset); observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
  async function status() {
    clearTimeout(timer);
    if (!header || document.hidden || loading) return;
    loading = true;
    document.getElementById('workspaceClock').textContent = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST';
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const r = await fetch('/api/dashboard', { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
      if (!r.ok) throw new Error('Status unavailable');
      const data = await r.json(); if (!data.ok || !data.market || typeof data.market.open !== 'boolean' || !data.bot) throw new Error('Status unavailable');
      const session = document.getElementById('workspaceSession');
      session.className = 'ws-state' + (data.market.open ? ' open' : '');
      session.innerHTML = '<i></i>' + escape(data.market.label || 'Session unknown');
      const mode = document.getElementById('workspaceMode');
      mode.textContent = (data.bot.configuredMode || data.bot.mode || 'UNKNOWN') + ' ORDERS';
      mode.title = 'Configured broker order mode. Engine modes are shown within their tools.';
    } catch (_) {
      const session = document.getElementById('workspaceSession'); session.className = 'ws-state error'; session.textContent = 'Status unavailable';
      document.getElementById('workspaceMode').textContent = 'MODE —';
    } finally { clearTimeout(timeout); loading = false; if (!document.hidden) timer = setTimeout(status, 60000); }
  }
  function init() {
    tools(); nav(); buildHeader(); status();
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && dialog && dialog.open) { e.preventDefault(); dialog.close(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openTools(); }
    });
    document.addEventListener('visibilitychange', () => { clearTimeout(timer); if (!document.hidden) status(); });
    window.addEventListener('pagehide', () => clearTimeout(timer));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
