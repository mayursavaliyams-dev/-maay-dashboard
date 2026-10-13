(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const numeric = value => value == null || value === '' || typeof value === 'boolean' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
  const format = (value, digits = 2) => numeric(value) === null ? '—' : Number(value).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const money = value => numeric(value) === null ? '—' : (Number(value) < 0 ? '−₹' : '₹') + format(Math.abs(Number(value)));
  const signClass = value => numeric(value) === null || Number(value) === 0 ? '' : Number(value) > 0 ? 'positive' : 'negative';
  const icon = name => '<svg class="icon" aria-hidden="true"><use href="#icon-' + name + '"/></svg>';
  const time = value => {
    const d = new Date(value);
    return value && Number.isFinite(d.getTime()) ? d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST' : 'Time unavailable';
  };
  const dateTime = value => {
    const d = new Date(value);
    return value && Number.isFinite(d.getTime()) ? d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST' : 'Time unavailable';
  };
  const names = { NIFTY: 'NIFTY 50', BANKNIFTY: 'BANK NIFTY', SENSEX: 'SENSEX' };
  const instruments = ['NIFTY', 'BANKNIFTY', 'SENSEX'];
  let snapshot = null, selected = 'NIFTY', period = 'session', filter = 'ALL', expanded = false;
  let inFlight = false, refreshQueued = false, timer = null, lastSuccess = null, lastError = null, failures = 0, plot = [];

  function changeText(quote) {
    const change = numeric(quote.change), pct = numeric(quote.changePct);
    if (change === null && pct === null) return 'Change unavailable';
    return (change === null ? '' : (change > 0 ? '+' : '') + format(change))
      + (pct === null ? '' : (change === null ? '' : ' ') + '(' + (pct > 0 ? '+' : '') + format(pct) + '%)');
  }

  function points(quote) {
    // Plot observations only. No synthetic history or candle-window daily change.
    return (Array.isArray(quote.history) ? quote.history : [])
      .filter(p => numeric(p.price) !== null && Number(p.price) > 0 && Number.isFinite(Number(p.t)))
      .map(p => ({ t: Number(p.t), price: Number(p.price) })).sort((a, b) => a.t - b.t)
      .filter((p, i, all) => !i || p.t > all[i - 1].t);
  }

  function spark(quote) {
    const rows = points(quote);
    if (rows.length < 2) return '<svg class="quote-spark" viewBox="0 0 100 42" aria-hidden="true"><path d="M3 27H97" stroke="#e5ebea" stroke-width="1" stroke-dasharray="3 4"/><text x="50" y="19" text-anchor="middle" fill="#a6afb7" font-size="7">No history yet</text></svg>';
    const lo = Math.min(...rows.map(p => p.price)), hi = Math.max(...rows.map(p => p.price));
    const span = hi - lo || Math.max(1, hi * .001), dt = rows[rows.length - 1].t - rows[0].t || 1;
    const path = rows.map((p, i) => (i ? 'L' : 'M') + (3 + (p.t - rows[0].t) / dt * 94).toFixed(1) + ' ' + (36 - (p.price - lo) / span * 28).toFixed(1)).join(' ');
    const color = rows[rows.length - 1].price >= rows[0].price ? '#329371' : '#cb6369';
    return '<svg class="quote-spark" viewBox="0 0 100 42" aria-label="Recorded price samples"><path d="' + path + '" fill="none" stroke="' + color + '" stroke-width="1.7" stroke-linejoin="round"/></svg>';
  }

  function quoteFor(inst) {
    return snapshot && snapshot.indices.find(q => (q.instrument || q.inst) === inst) || { instrument: inst, freshness: 'missing', price: null, history: [] };
  }

  function renderQuotes() {
    $('marketCards').innerHTML = instruments.map(inst => {
      const q = quoteFor(inst), state = lastError && snapshot ? 'stale' : q.freshness || 'missing';
      const label = lastError && snapshot ? 'Last snapshot' : ({ fresh: 'Live quote', stale: 'Stale quote', closed: 'Last quote', missing: 'Unavailable' }[state] || 'Unavailable');
      const instLink = window.agLinks ? agLinks.inst(inst, 'oi.html', { text: names[inst], title: 'Open ' + names[inst] + ' open interest' }) : esc(names[inst]);
      return '<article class="market-card' + (selected === inst ? ' selected' : '') + '"><div class="quote-title">' + instLink + '<span class="badge ' + esc(state) + '">' + label + '</span></div><div class="quote-body"><div><div class="quote-price">' + format(q.price) + '</div><div class="quote-change ' + signClass(q.change) + '">' + changeText(q) + '</div></div>' + spark(q) + '</div><div class="quote-footer"><span>' + esc(q.source || 'Awaiting source') + ' · ' + esc(q.updatedAt ? dateTime(q.updatedAt) : 'No quote received') + '</span><button data-select-index="' + inst + '" aria-label="View ' + names[inst] + ' chart">View chart ' + icon('arrow') + '</button></div></article>';
    }).join('');
  }

  function renderChart() {
    const q = quoteFor(selected);
    $('chartInstrument').value = selected;
    $('chartPrice').textContent = format(q.price);
    $('chartChange').textContent = changeText(q);
    $('chartChange').className = 'quote-change ' + signClass(q.change);
    $('chartDescription').textContent = names[selected] + ' · Recorded prices';
    $('chartSource').textContent = (q.source || 'Awaiting source') + (q.updatedAt ? ' · ' + (q.timestampBasis === 'receipt' ? 'Received ' : 'Recorded ') + dateTime(q.updatedAt) : ' · No quote received');
    $('fullChartLink').href = '/chart-any.html?symbol=' + encodeURIComponent(selected);
    let rows = points(q);
    if (period === 'hour' && rows.length) {
      // The last hour of recorded history, including an ended session.
      const end = rows[rows.length - 1].t;
      rows = rows.filter(p => p.t >= end - 3600000);
    }
    const W = 700, H = 244, left = 8, right = W - 62, top = 16, bottom = H - 31;
    let svg = '';
    for (let i = 0; i < 5; i++) {
      const y = top + i * (bottom - top) / 4;
      svg += '<path d="M' + left + ' ' + y + 'H' + right + '" stroke="#eef1f3" stroke-width="1" stroke-dasharray="3 4"/>';
    }
    plot = [];
    $('chartEmpty').hidden = rows.length > 1;
    $('marketChart').setAttribute('aria-label', names[selected] + (rows.length > 1 ? ' recorded price history, ' + rows.length + ' samples' : ' price history unavailable'));
    if (rows.length > 1) {
      const low = Math.min(...rows.map(p => p.price)), high = Math.max(...rows.map(p => p.price));
      const padding = (high - low || high * .001 || 1) * .17, lo = low - padding, hi = high + padding;
      const duration = rows[rows.length - 1].t - rows[0].t || 1;
      plot = rows.map(p => ({ ...p, x: left + (p.t - rows[0].t) / duration * (right - left), y: bottom - (p.price - lo) / (hi - lo) * (bottom - top) }));
      const path = plot.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(2) + ' ' + p.y.toFixed(2)).join(' ');
      const last = plot[plot.length - 1], color = rows[rows.length - 1].price >= rows[0].price ? '#278f68' : '#c76269';
      svg += '<defs><linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + color + '" stop-opacity=".12"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></linearGradient></defs>';
      svg += '<path d="' + path + ' L' + last.x + ' ' + bottom + ' L' + plot[0].x + ' ' + bottom + ' Z" fill="url(#chartFill)"/>';
      svg += '<path d="' + path + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><circle cx="' + last.x + '" cy="' + last.y + '" r="3" fill="' + color + '"/>';
      for (let i = 0; i < 5; i++) {
        const y = top + i * (bottom - top) / 4;
        svg += '<text x="' + (right + 9) + '" y="' + (y + 3) + '" fill="#9aa4ad" font-size="9">' + format(hi - i * (hi - lo) / 4, 0) + '</text>';
      }
      for (let i = 0; i < 4; i++) {
        const t = rows[0].t + duration * i / 3, x = left + (right - left) * i / 3;
        svg += '<text x="' + x + '" y="' + (H - 9) + '" fill="#9aa4ad" font-size="9" text-anchor="' + (i === 0 ? 'start' : i === 3 ? 'end' : 'middle') + '">' + esc(time(t).replace(' IST', '')) + '</text>';
      }
    }
    $('marketChart').innerHTML = svg;
    $('chartTooltip').hidden = true;
  }

  function renderPortfolio() {
    const p = snapshot.portfolio || {};
    $('openPnl').textContent = money(p.unrealized);
    $('openPnl').className = 'stat-value ' + signClass(p.unrealized);
    $('pnlNote').textContent = p.unrealized == null ? (p.knownUnrealized == null ? 'P&L unavailable' : money(p.knownUnrealized) + ' known subtotal · incomplete') : 'Engine-reported unrealized P&L';
    $('openCount').textContent = format(p.openCount, 0);
    $('positionBadge').textContent = format(p.openCount, 0);
    $('pricedCount').textContent = p.pricedCount == null ? '—' : format(p.pricedCount, 0) + ' / ' + format(p.openCount, 0);
    $('positionNote').textContent = lastError ? 'Last snapshot · ' + time(lastSuccess) : 'All reporting engines · internal book';
    $('pricedNote').textContent = p.unpricedCount == null ? 'Book completeness unknown' : p.unpricedCount ? p.unpricedCount + ' positions have unknown P&L' : 'Every reported position has a P&L';
    const warning = (snapshot.issues || []).filter(i => ['UNPRICED_POSITIONS', 'BOOK_UNAVAILABLE', 'OLDER_POSITIONS'].includes(i.code));
    $('positionWarning').hidden = !warning.length;
    $('positionWarning').textContent = warning.map(i => i.detail).join(' ');
    renderPositions();
  }

  function renderPositions() {
    const p = snapshot && snapshot.portfolio;
    if (!p || p.openCount == null) {
      $('positionsBody').innerHTML = '<tr><td colspan="5" class="table-empty">Position book unavailable. Check data health.</td></tr>';
      $('positionPage').textContent = 'Book unavailable';
      $('showPositions').hidden = true;
      return;
    }
    const all = (p.positions || []).filter(row => filter === 'ALL' || row.inst === filter);
    const visible = expanded ? all : all.slice(0, 6);
    $('positionsBody').innerHTML = visible.length ? visible.map(row => {
      const legs = Array.isArray(row.legs) ? row.legs : [], l = legs[0] || {};
      /* T173: each leg by its full contract name. /api/dashboard positions carry no expiry date today
         (l.expiry / row.expiry absent) → the name reads "(expiry unknown)", never a guessed date. */
      const cn = x => agContract.text({ symbol: row.inst, expiry: x.expiry || row.expiry, type: x.type, strike: x.strike });
      const label = window.agContract && legs.length
        ? (legs.length === 1 ? cn(l) : String(row.structure || '').replace(/_/g, ' ') + ' · ' + legs.map(cn).join(' / '))
        : row.inst + (legs.length === 1 ? ' ' + (l.strike == null ? '' : format(l.strike, 0) + ' ') + (l.type || '') : ' · ' + String(row.structure || '').replace(/_/g, ' '));
      const link = window.agLinks && l.strike && legs.length === 1 ? agLinks.strike(row.inst, l.strike, l.type, { text: label }) : esc(label);
      const mark = row.mtmUnit === 'rupees' ? money(row.mtm) + '<span class="contract-detail">MTM · rupees</span>' : format(row.mtm);
      return '<tr><td><span class="contract-label">' + link + '</span><span class="contract-detail">' + esc(row.engine) + (row.entryAt ? ' · ' + esc(/^\d{4}-\d{2}-\d{2}T/.test(String(row.entryAt)) ? dateTime(row.entryAt) : row.entryAt) : '') + '</span></td><td>' + format(row.qty, 0) + '<span class="contract-detail">' + (numeric(row.lot) === null ? 'Lot size unknown' : format(row.lot, 0) + ' per lot') + '</span></td><td>' + format(row.entryPx) + '</td><td>' + mark + '</td><td class="' + signClass(row.pnl) + '">' + money(row.pnl) + (row.pnl == null ? '<span class="contract-detail">Unpriced</span>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="5" class="table-empty">' + (p.openCount === 0 ? p.complete ? 'No open positions. The book is flat.' : 'No positions reported. The book is incomplete.' : 'No ' + esc(names[filter] || filter) + ' positions in the reported book.') + '</td></tr>';
    $('positionPage').textContent = 'Showing ' + visible.length + ' of ' + all.length + ' positions';
    $('showPositions').hidden = all.length <= 6;
    $('showPositions').textContent = expanded ? 'Show fewer' : 'Show all ' + all.length + ' positions';
  }

  function renderHealth() {
    const f = snapshot.feeds || {}, open = snapshot.market.open;
    const quotes = instruments.map(quoteFor), fresh = quotes.filter(q => q.freshness === 'fresh').length;
    const known = quotes.filter(q => numeric(q.price) !== null).length;
    const attention = open && (fresh < instruments.length || /CRITICAL|DEGRADED|OUTAGE|DOWN|UNKNOWN/.test(f.status || 'UNKNOWN'));
    $('healthSummary').className = 'health-summary' + (lastError ? ' error' : attention ? ' warning' : '');
    $('healthTitle').textContent = lastError ? 'Dashboard connection lost' : !open ? 'Market session closed' : attention ? 'Data needs attention' : 'Quotes are up to date';
    $('healthDetail').textContent = lastError ? 'Latest data could not be checked' : open ? fresh + ' of 3 index quotes fresh' : known + ' of 3 last quotes available';
    const feedItems = Array.isArray(f.items) ? f.items : [];
    $('feedRows').innerHTML = feedItems.map(feed => {
      const live = !!feed.live, state = open ? (live ? 'ok' : 'bad') : '';
      const wanted = numeric(feed.wanted), data = numeric(feed.withData);
      const detail = wanted && data != null ? data + ' / ' + wanted + ' contracts' : feed.present === false ? 'Starts with a scanner' : 'Feed connection';
      return '<div class="feed-row"><div><strong>' + esc(feed.name || 'Market feed') + '</strong><small>' + detail + '</small></div><span class="feed-status ' + state + '"><i class="dot"></i>' + (live ? 'Connected' : open ? 'Offline' : 'Idle') + '</span></div>';
    }).join('') + '<div class="feed-row"><div><strong>Bot server</strong><small>' + esc(snapshot.bot.connector || 'Connector unknown') + '</small></div><span class="feed-status ok"><i class="dot"></i>Reachable</span></div><div class="feed-row"><div><strong>Position marks</strong><small>Engine-reported P&amp;L</small></div><span class="feed-status ' + (snapshot.portfolio.complete ? 'ok' : 'warning') + '"><i class="dot"></i>' + (snapshot.portfolio.complete ? 'Complete' : 'Incomplete') + '</span></div>';
    $('healthNote').textContent = open ? 'Live = quote received within 30 seconds. Connection alone does not mean prices are fresh.' : 'Outside market hours, quotes are labelled with their last observation time.';
    if (lastError) $('feedRows').querySelectorAll('.feed-status').forEach(el => { el.className = 'feed-status'; el.textContent = 'Unverified'; });
  }

  function renderEngines() {
    const engines = Array.isArray(snapshot.engines) ? snapshot.engines : [];
    $('botState').textContent = lastError ? 'Unverified' : snapshot.bot.running == null ? 'Unknown' : snapshot.bot.running ? 'Running' : 'Stopped';
    const active = engines.filter(e => e.enabled && !e.halted).length;
    $('engineCount').textContent = lastError ? 'Last reported engine status' : active + ' enabled · ' + engines.filter(e => e.available).length + ' reporting';
    $('engineRows').innerHTML = engines.slice(0, 5).map(e => '<div class="engine-row"><span class="engine-icon">' + icon('bot') + '</span><div><strong>' + esc(e.label || e.key) + '</strong><small>' + esc(e.mode || 'Mode unknown') + ' · ' + (e.openCount == null ? 'Book unavailable' : e.openCount + ' open') + '</small></div><span class="badge' + (e.enabled && !e.halted ? ' enabled' : '') + '">' + (e.available === false ? 'Unavailable' : e.halted ? 'Halted' : e.enabled ? 'Enabled' : 'Paused') + '</span></div>').join('')
      + (engines.length > 5 ? '<div class="engine-row"><a class="text-link" href="/dashboard-advanced.html">View all ' + engines.length + ' engines ' + icon('arrow') + '</a></div>' : '');
    if (lastError) $('engineRows').querySelectorAll('.badge').forEach(el => { el.className = 'badge'; el.textContent = 'Unverified'; });
  }

  function renderActivity() {
    const alerts = Array.isArray(snapshot.alerts) ? snapshot.alerts : [];
    const issues = (snapshot.issues || []).filter(i => i.severity !== 'info').slice(0, 2);
    $('activityRows').innerHTML = issues.map(i => '<div class="activity-row"><span class="activity-icon">' + icon('alert') + '</span><div><strong>' + esc(i.title) + '</strong><p>' + esc(i.detail) + '</p><small>Current data check</small></div></div>').join('')
      + alerts.slice(0, 5).map(a => '<div class="activity-row' + (a.stale ? ' historical' : '') + '"><span class="activity-icon">' + icon('clock') + '</span><div><strong>' + esc(a.title || a.kind || 'Bot event') + '</strong>' + (a.body ? '<p>' + esc(a.body) + '</p>' : '') + '<small>' + esc(dateTime(a.at)) + (a.stale ? ' · Historical' : '') + '</small></div></div>').join('')
      || '<div class="activity-empty">No recent alerts in the bot inbox.</div>';
  }

  function renderBanner() {
    if (lastError) {
      $('dataBanner').hidden = false;
      $('dataBanner').className = 'data-banner error';
      $('bannerText').textContent = 'Dashboard update failed: ' + lastError + (lastSuccess ? '. Displaying the last snapshot from ' + time(lastSuccess) + '.' : '. Retrying automatically.');
      return;
    }
    const issues = snapshot ? snapshot.issues || [] : [];
    const critical = issues.filter(i => i.severity === 'warning' || i.severity === 'error');
    const first = critical.find(i => ['STALE_QUOTES', 'MISSING_QUOTES', 'BOOK_UNAVAILABLE', 'FEED_HEALTH'].includes(i.code)) || critical[0];
    $('dataBanner').hidden = !first;
    $('dataBanner').className = 'data-banner';
    $('bannerText').textContent = first ? first.title + ' · ' + first.detail : '';
  }

  function render() {
    $('clock').textContent = time(Date.now());
    if (!snapshot) { renderQuotes(); renderChart(); renderBanner(); return; }
    $('marketSession').className = 'session-chip' + (!lastError && snapshot.market.open ? ' open' : '');
    $('marketSession').innerHTML = '<i class="dot"></i>' + esc(lastError ? 'Session unverified' : snapshot.market.label || 'Market status unknown');
    $('tradeMode').textContent = (snapshot.bot.configuredMode || snapshot.bot.mode || 'UNKNOWN') + ' ORDERS';
    $('tradeMode').title = 'Configured broker order mode. Individual engine modes are shown below.';
    $('sessionDate').textContent = new Date(snapshot.generatedAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase();
    renderQuotes(); renderChart(); renderPortfolio(); renderHealth(); renderEngines(); renderActivity(); renderBanner();
    $('lastUpdated').textContent = lastError ? 'Update failed · Last snapshot ' + time(lastSuccess) : 'Updated ' + time(snapshot.generatedAt) + ' · ' + (snapshot.market.open ? 'Auto refresh every 5s' : 'Auto refresh every 30s');
  }

  function schedule() {
    clearTimeout(timer);
    if (document.hidden) return;
    const base = snapshot && !snapshot.market.open ? 30000 : 5000;
    timer = setTimeout(refresh, Math.min(60000, base * Math.max(1, Math.min(4, failures))));
  }

  async function refresh() {
    if (inFlight || document.hidden) return;
    inFlight = true;
    $('refreshBtn').disabled = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch('/api/dashboard', { cache: 'no-store', signal: controller.signal, credentials: 'same-origin' });
      if (response.status === 401) { window.location.assign('/login.html'); return; }
      if (!response.ok) throw new Error(response.status === 404 ? 'Updated bot server needs a restart' : 'Server returned ' + response.status);
      const data = await response.json();
      if (!data || data.ok !== true || !Array.isArray(data.indices) || !data.portfolio || !data.market || !data.bot || !Number.isFinite(Date.parse(data.generatedAt))) throw new Error('Incomplete dashboard response');
      snapshot = data;
      lastSuccess = data.generatedAt;
      lastError = null;
      failures = 0;
      render();
    } catch (error) {
      lastError = error.name === 'AbortError' ? 'Request timed out' : error.message;
      failures++;
      render();
      if (!snapshot) {
        $('healthSummary').className = 'health-summary error';
        $('healthTitle').textContent = 'Dashboard connection lost';
        $('healthDetail').textContent = 'Latest data could not be checked';
        $('botState').textContent = 'Unverified';
        $('marketSession').textContent = 'Session unverified';
      }
      $('lastUpdated').textContent = lastSuccess ? 'Update failed · Last snapshot ' + time(lastSuccess) : 'Unable to load dashboard · Retrying automatically';
    } finally {
      clearTimeout(timeout);
      inFlight = false;
      $('refreshBtn').disabled = false;
      if (refreshQueued) { refreshQueued = false; refresh(); } else schedule();
    }
  }

  function setupRail() {
    // Keep the shared catalog authoritative; the overview exposes frequent tools
    // in its rail and the complete original catalog in the searchable dialog.
    const nav = $('agrailNav');
    if (!nav) return;
    const all = Array.from(nav.querySelectorAll('a'));
    const grid = $('toolsGrid');
    all.forEach(a => { const copy = a.cloneNode(true); copy.className = ''; copy.removeAttribute('aria-current'); grid.appendChild(copy); });
    const primary = [
      ['/dashboard.html', 'Overview', 'grid'], ['/trade.html', 'Positions & trades', 'wallet'],
      ['/option-chains.html', 'Option chains', 'layers'], ['/opt-watch.html', 'Contract watchlist', 'eye'],
      ['/orb-scanner.html', 'Scanners', 'scan'], ['/chart-any.html', 'Charts', 'chart'],
      ['/news-panel.html', 'Market news', 'news'], ['/data-panel.html', 'Data health', 'pulse'],
      ['/dashboard-advanced.html', 'Advanced workspace', 'terminal']
    ];
    nav.replaceChildren();
    const heading = document.createElement('div'); heading.className = 'nav-heading'; heading.textContent = 'WORKSPACE'; nav.appendChild(heading);
    primary.forEach((item, i) => {
      if (i === 6) { const h = document.createElement('div'); h.className = 'nav-heading tools'; h.textContent = 'MONITOR'; nav.appendChild(h); }
      const original = all.find(a => a.getAttribute('href') === item[0]);
      if (!original) return;
      const a = original.cloneNode(false);
      a.innerHTML = '<i>' + icon(item[2]) + '</i><span>' + item[1] + '</span>';
      nav.appendChild(a);
    });
    const tools = document.createElement('button'); tools.type = 'button'; tools.className = 'rail-all-tools'; tools.id = 'allToolsBtn';
    tools.innerHTML = icon('grid') + 'All tools <span style="margin-left:auto;opacity:.5">' + all.length + '</span>';
    tools.addEventListener('click', () => { $('toolsDialog').showModal(); $('toolSearch').focus(); }); nav.appendChild(tools);
    const rail = nav.closest('aside');
    const footer = document.createElement('div'); footer.className = 'rail-footer';
    footer.innerHTML = '<strong>Built for a clearer view.</strong><p>Prices, positions, and signals<br>with their sources in sight.</p><a href="/help.html">Workspace guide ' + icon('arrow') + '</a>';
    rail.appendChild(footer);
    rail.querySelector('.agrail-logo').innerHTML = 'Λ';
    rail.querySelector('.agrail-name').innerHTML = 'antigravity <b>PRO</b>';
  }

  function setup() {
    setupRail();
    $('topToolsBtn').addEventListener('click', () => { $('toolsDialog').showModal(); $('toolSearch').focus(); });
    $('refreshBtn').addEventListener('click', refresh);
    $('chartInstrument').addEventListener('change', e => { selected = e.target.value; renderQuotes(); renderChart(); });
    $('marketCards').addEventListener('click', e => {
      const btn = e.target.closest('[data-select-index]');
      if (btn) { selected = btn.dataset.selectIndex; renderQuotes(); renderChart(); }
    });
    document.querySelectorAll('[data-period]').forEach(btn => btn.addEventListener('click', () => {
      period = btn.dataset.period;
      document.querySelectorAll('[data-period]').forEach(b => { const on = b === btn; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
      renderChart();
    }));
    document.querySelectorAll('[data-position-filter]').forEach(btn => btn.addEventListener('click', () => {
      filter = btn.dataset.positionFilter; expanded = false;
      document.querySelectorAll('[data-position-filter]').forEach(b => { const on = b === btn; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
      renderPositions();
    }));
    $('showPositions').addEventListener('click', () => { expanded = !expanded; renderPositions(); });
    $('toolSearch').addEventListener('input', e => {
      const q = e.target.value.trim().toLowerCase(); let found = 0;
      $('toolsGrid').querySelectorAll('a').forEach(a => { a.hidden = !a.textContent.toLowerCase().includes(q); if (!a.hidden) found++; });
      $('toolsEmpty').hidden = found > 0;
    });
    document.querySelectorAll('[data-close-dialog]').forEach(btn => btn.addEventListener('click', () => btn.closest('dialog').close()));
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      const dialog = [$('toolsDialog'), $('haltDialog')].find(d => d.open);
      if (dialog) { e.preventDefault(); dialog.close(); }
    });
    document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', e => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close(); } }));
    $('haltBtn').addEventListener('click', () => { $('haltResult').textContent = ''; $('haltDialog').showModal(); });
    $('confirmHalt').addEventListener('click', async () => {
      const btn = $('confirmHalt'); btn.disabled = true;
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch('/api/engine/halt-all', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', signal: controller.signal, body: JSON.stringify({ by: 'dashboard-overview' }) });
        const data = await response.json();
        if (!response.ok || data.ok === false || data.allStopped === false) {
          const failed = Array.isArray(data.failed) && data.failed.length ? ' Engines not stopped: ' + data.failed.join(', ') + '.' : '';
          const persisted = data.persisted && data.persisted !== 'OK' ? ' Stop settings were not fully saved: ' + data.persisted + '.' : '';
          throw new Error((data.error || 'The stop request was not fully successful.') + failed + persisted + ' Check engine status before retrying.');
        }
        $('haltResult').textContent = 'Stop request received. Check engine status below; existing positions remain open.';
      } catch (e) { $('haltResult').textContent = (e.name === 'AbortError' ? 'Stop request timed out; check engine status before retrying.' : e.message); }
      finally { clearTimeout(timeout); btn.disabled = false; if (inFlight) refreshQueued = true; else await refresh(); }
    });
    $('chartStage').addEventListener('pointermove', e => {
      if (plot.length < 2) return;
      const bounds = $('chartStage').getBoundingClientRect(), x = (e.clientX - bounds.left) / bounds.width * 700;
      const nearest = plot.reduce((a, b) => Math.abs(a.x - x) <= Math.abs(b.x - x) ? a : b);
      $('chartTooltip').textContent = time(nearest.t) + ' · ' + format(nearest.price); $('chartTooltip').hidden = false;
      $('chartTooltip').style.left = Math.max(6, Math.min(bounds.width - 145, e.clientX - bounds.left + 10)) + 'px';
    });
    $('chartStage').addEventListener('pointerleave', () => { $('chartTooltip').hidden = true; });
    document.addEventListener('visibilitychange', () => { clearTimeout(timer); if (!document.hidden) refresh(); });
    window.addEventListener('online', refresh);
    window.addEventListener('pagehide', () => clearTimeout(timer));
    $('clock').textContent = time(Date.now());
    render();
    refresh();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
  else setup();
})();
