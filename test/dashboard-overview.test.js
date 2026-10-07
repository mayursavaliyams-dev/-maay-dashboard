/**
 * Dashboard overview regressions. Run: node test/dashboard-overview.test.js
 * @test:unit @test:regression @test:failure @test:integration @test:security
 *
 * Runs the browser renderer with a controlled transport and clock. No engines,
 * real network requests, broker actions, or production ledgers are involved.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUB = path.join(__dirname, '..', 'public');
const read = file => fs.readFileSync(path.join(PUB, file), 'utf8');
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks++; console.log('  ✓ ' + message); };

class Element {
  constructor(id = '') {
    this.id = id; this.textContent = ''; this.innerHTML = ''; this.className = '';
    this.hidden = false; this.disabled = false; this.style = {}; this.dataset = {};
    this.attributes = {}; this.listeners = {};
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      contains: name => classes.has(name),
      toggle: (name, on = !classes.has(name)) => on ? classes.add(name) : classes.delete(name),
    };
  }
  addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  appendChild() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  dispatch(type, event = {}) {
    const value = { target: this, currentTarget: this, preventDefault() {}, ...event };
    for (const callback of this.listeners[type] || []) callback(value);
  }
}

function browser() {
  const elements = new Map(), requests = [], timers = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element(id));
    return elements.get(id);
  };
  let timerId = 0;
  const document = Object.assign(new Element(), {
    readyState: 'complete', hidden: false, visibilityState: 'visible',
    documentElement: new Element('html'), body: new Element('body'), head: new Element('head'),
    // The shared rail has its own tests. It is absent from this renderer fixture.
    getElementById: id => id === 'agrailNav' ? null : get(id), createElement: () => new Element(),
    querySelector: selector => selector.startsWith('#') ? get(selector.slice(1)) : null,
  });
  const window = Object.assign(new Element(), {
    document, location: { search: '', pathname: '/dashboard.html', href: 'http://fixture/dashboard.html' },
    innerWidth: 1440, innerHeight: 900,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  const setTimeout = (callback, delay) => {
    const id = ++timerId; timers.set(id, { callback, delay }); return id;
  };
  const clearTimeout = id => timers.delete(id);
  const setInterval = (callback, delay) => {
    const id = ++timerId; timers.set(id, { callback, delay, repeating: true }); return id;
  };
  const fetch = (url, options) => new Promise((resolve, reject) => {
    requests.push({ url, options, resolve, reject });
    if (options.signal) options.signal.addEventListener('abort', () => {
      const error = new Error('Request aborted'); error.name = 'AbortError'; reject(error);
    });
  });
  const context = {
    window, document, location: window.location, localStorage: window.localStorage,
    fetch, setTimeout, clearTimeout, setInterval, clearInterval: clearTimeout, URLSearchParams, URL, AbortController,
    console, Date, Intl, Event: function Event(type) { this.type = type; },
    getComputedStyle: () => ({ getPropertyValue: name => ({
      '--gain': '#53d0a1', '--loss': '#ff8d95', '--border': '#293445', '--muted': '#a1afc1',
    })[name] || '' }),
    requestAnimationFrame: callback => setTimeout(callback, 16),
    cancelAnimationFrame: clearTimeout,
  };
  Object.assign(window, { fetch, setTimeout, clearTimeout, setInterval, clearInterval: clearTimeout,
    requestAnimationFrame: context.requestAnimationFrame });
  vm.createContext(context);
  vm.runInContext(read('js/links.js'), context, { filename: 'links.js' });
  // links.js installs onto window, as it does in a real browser.
  context.agLinks = window.agLinks;
  vm.runInContext(read('js/dashboard.js'), context, { filename: 'dashboard.js' });
  document.dispatch('DOMContentLoaded');
  return { context, document, window, elements, get, requests, timers };
}

const flush = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };
const respond = (request, body, status = 200) => request.resolve({
  ok: status >= 200 && status < 300, status, json: async () => body,
});

function snapshot() {
  const now = Date.now();
  return {
    ok: true, version: 1, generatedAt: new Date(now).toISOString(),
    market: { open: true, label: 'Market open', day: '2026-10-05', tradingDay: true },
    bot: { mode: 'PAPER', running: true, connected: true, connector: 'Dhan' },
    indices: [
      { instrument: 'NIFTY', inst: 'NIFTY', price: 24200, change: 0, changePct: 0,
        high: 24300, low: 24100, source: 'Dhan', updatedAt: new Date(now).toISOString(), ageMs: 0, freshness: 'fresh', history: [] },
      { instrument: 'BANKNIFTY', inst: 'BANKNIFTY', price: null, change: null, changePct: null,
        high: null, low: null, source: null, updatedAt: null, ageMs: null, freshness: 'missing', history: [] },
      { instrument: 'SENSEX', inst: 'SENSEX', price: 80000, change: 20, changePct: 0.025,
        high: 80100, low: 79900, source: 'Dhan', updatedAt: new Date(now - 60000).toISOString(), ageMs: 60000, freshness: 'stale', history: [] },
    ],
    portfolio: {
      scope: 'internal_book', realizedScope: 'directional_today', realized: 0,
      unrealized: null, knownUnrealized: 0, total: null, complete: false,
      openCount: 2, pricedCount: 1, unpricedCount: 1,
      positions: [
        { id: 'priced', inst: 'NIFTY', engine: 'trend', qty: 1, strategy: 'TREND', pnl: 0 },
        { id: 'unpriced', inst: 'SENSEX', engine: 'gamma', qty: 1, strategy: 'BLAST', pnl: null },
      ],
    },
    feeds: { status: 'DEGRADED', actionable: true, items: [], gate: null },
    engines: [],
    alerts: [{ id: 'safe', title: '<img src=x onerror=alert(1)>', body: 'A < B & C', kind: 'info', at: new Date(now).toISOString() }],
    issues: [],
  };
}

(async () => {
  console.log('dashboard-overview');
  const b = browser();
  ok(b.requests.length === 1 && b.requests[0].url === '/api/dashboard',
    'the overview reads one coherent dashboard snapshot on startup');
  ok(b.requests[0].options.cache === 'no-store',
    'refreshes bypass cached dashboard responses');

  ok((b.get('refreshBtn').listeners.click || []).length > 0,
    'manual refresh is connected to the same transport');
  b.get('refreshBtn').dispatch('click');
  b.get('refreshBtn').dispatch('click');
  ok(b.requests.length === 1,
    'repeated refreshes during a pending request do not overlap snapshots');

  respond(b.requests[0], snapshot());
  await flush();
  ok(!b.get('chartEmpty').hidden && !/linearGradient/.test(b.get('marketChart').innerHTML),
    'missing history leaves an explicit empty chart instead of invented samples');
  ok(/Stale quote/.test(b.get('marketCards').innerHTML) && /Unavailable/.test(b.get('marketCards').innerHTML),
    'stale and absent quotes retain their distinct visible states');
  ok(b.get('openPnl').textContent === '—',
    'an incomplete open book displays unknown P&L instead of a false zero');
  ok(b.get('openCount').textContent === '2',
    'open count comes from the unified position book');
  ok(/0/.test(b.get('pnlNote').textContent),
    'a known subtotal of zero remains a value, even while the total is unknown');
  ok(/0(?:\.00)?%/.test(b.get('chartChange').textContent),
    'a genuine unchanged index is displayed as zero percent');
  ok(/&lt;img/.test(b.get('activityRows').innerHTML) && !/<img\s+src=x/.test(b.get('activityRows').innerHTML),
    'inbox titles are escaped before entering activity markup');
  ok(/oi\.html\?inst=NIFTY/.test(b.get('marketCards').innerHTML),
    'market cards carry working instrument deep links');
  b.get('chartInstrument').value = 'SENSEX';
  b.get('chartInstrument').dispatch('change');
  ok(b.get('chartPrice').textContent === '80,000.00' && b.requests.length === 1,
    'instrument switching reads the coherent snapshot without racing another request');
  b.get('chartInstrument').value = 'NIFTY';
  b.get('chartInstrument').dispatch('change');
  ok(b.timers.size === 1 && [...b.timers.values()][0].delay === 5000,
    'successful market-hours polling keeps one scheduled refresh');

  b.get('refreshBtn').dispatch('click');
  ok(b.requests.length === 2, 'refresh works again when the previous request settles');
  b.requests[1].reject(new Error('Fixture connection lost'));
  await flush();
  ok(!b.get('dataBanner').hidden,
    'a failed refresh produces a visible data warning');
  const stateText = b.get('bannerText').textContent + ' ' + b.get('lastUpdated').textContent;
  ok(/last|stale|offline|outdated|older/i.test(stateText),
    'retained values are explicitly identified as an older snapshot after failure');
  ok(b.get('openCount').textContent === '2',
    'a transport error preserves the last known book while displaying its warning');
  ok(b.get('botState').textContent === 'Unverified' && /connection lost/i.test(b.get('healthTitle').textContent),
    'failed updates also withdraw unverified bot and connection claims');

  b.get('refreshBtn').dispatch('click');
  ok(b.requests.length === 3, 'a failed refresh releases the request guard for recovery');
  const recovered = snapshot();
  recovered.portfolio.unrealized = 0;
  recovered.portfolio.knownUnrealized = 0;
  recovered.portfolio.total = 0;
  recovered.portfolio.complete = true;
  recovered.portfolio.openCount = 0;
  recovered.portfolio.pricedCount = 0;
  recovered.portfolio.unpricedCount = 0;
  recovered.portfolio.positions = [];
  recovered.indices[0].history = [
    { t: Date.now() - 60000, price: 24100 }, { t: Date.now(), price: 24200 },
  ];
  respond(b.requests[2], recovered);
  await flush();
  ok(/0/.test(b.get('openPnl').textContent) && b.get('openPnl').textContent !== '—',
    'a complete empty book correctly displays zero P&L on recovery');
  ok(b.get('openCount').textContent === '0',
    'zero open positions remain distinguishable from an unavailable book');
  ok(b.get('dataBanner').hidden && b.get('botState').textContent === 'Running',
    'a successful refresh clears the connection warning and restores verified status');
  ok(b.get('chartEmpty').hidden && /linearGradient/.test(b.get('marketChart').innerHTML),
    'recorded history produces the chart when observations are available');
  ok(b.get('chartChange').textContent === '0.00 (0.00%)',
    'daily change remains the server value even when recorded history rises by 100 points');

  b.document.hidden = true;
  b.document.dispatch('visibilitychange');
  b.get('refreshBtn').dispatch('click');
  ok(b.timers.size === 0 && b.requests.length === 3,
    'hidden tabs cancel polling and cannot start a refresh');
  b.document.hidden = false;
  b.document.dispatch('visibilitychange');
  ok(b.requests.length === 4, 'returning to the visible tab immediately refreshes its snapshot');
  const closed = { ...recovered, market: { ...recovered.market, open: false, label: 'Market closed' } };
  respond(b.requests[3], closed);
  await flush();
  ok(b.timers.size === 1 && [...b.timers.values()][0].delay === 30000,
    'closed-market polling slows to one refresh every thirty seconds');

  b.get('refreshBtn').dispatch('click');
  respond(b.requests[4], { ok: true }, 503);
  await flush();
  ok(/503/.test(b.get('bannerText').textContent) && b.get('openCount').textContent === '0',
    'an HTTP failure is reported without replacing the last complete snapshot');
  b.get('refreshBtn').dispatch('click');
  respond(b.requests[5], { ok: true, generatedAt: 'bad timestamp', indices: [] });
  await flush();
  ok(/Incomplete dashboard response/.test(b.get('bannerText').textContent),
    'an incomplete JSON payload produces an explicit error rather than false data');
  ok(b.timers.size === 1 && [...b.timers.values()][0].delay === 60000,
    'repeated failures back off instead of repeatedly hitting an unavailable server');

  b.get('refreshBtn').dispatch('click');
  const timeout = [...b.timers].find(([, value]) => value.delay === 10000);
  ok(!!timeout, 'pending requests have a bounded timeout');
  b.timers.delete(timeout[0]); timeout[1].callback();
  await flush();
  ok(/Request timed out/.test(b.get('bannerText').textContent) && !b.get('refreshBtn').disabled,
    'a timed-out request reports its failure and releases the refresh control');
  b.get('refreshBtn').dispatch('click');
  ok(b.requests.length === 8, 'the dashboard can recover after its transport timeout');
  respond(b.requests[7], recovered);
  await flush();
  ok(b.timers.size === 1 && [...b.timers.values()][0].delay === 5000,
    'recovery resets failure backoff and keeps one market-hours refresh scheduled');

  // Only the fixture transport is exercised; this never stops a real engine.
  b.get('haltBtn').dispatch('click');
  ok(b.get('haltDialog').open && b.requests.length === 8,
    'opening the stop dialog requires a separate confirmation before any control request');
  b.get('confirmHalt').dispatch('click');
  ok(b.requests.length === 9 && b.requests[8].url === '/api/engine/halt-all'
    && b.requests[8].options.method === 'POST',
    'confirming stop uses the supported halt endpoint');
  respond(b.requests[8], { ok: true });
  await flush();
  ok(b.requests.length === 10 && b.requests[9].url === '/api/dashboard',
    'an acknowledged stop refreshes the dashboard to verify resulting engine status');
  respond(b.requests[9], recovered);
  await flush();
  ok(!b.get('confirmHalt').disabled && /existing positions remain open/.test(b.get('haltResult').textContent),
    'the stop result describes its scope and releases the confirmation control');

  b.get('haltBtn').dispatch('click');
  b.get('confirmHalt').dispatch('click');
  respond(b.requests[10], {
    ok: false, allStopped: false, failed: ['gamma-blast', 'limit-order'],
    persisted: 'FAILED: disk full',
    results: { strangle: 'HALTED', 'gamma-blast': 'FAILED: engine unavailable', 'limit-order': 'FAILED: disk full' },
  }, 500);
  await flush();
  const partialStop = b.get('haltResult').textContent;
  ok(/gamma-blast/.test(partialStop) && /limit-order/.test(partialStop) && /disk full/.test(partialStop),
    'a partial stop names the failed engines and the durable-state failure');
  ok(b.requests.length === 12 && b.requests[11].url === '/api/dashboard',
    'a partially failed stop refreshes status so the operator can verify what stopped');

  const incompleteEmpty = {
    ...recovered,
    portfolio: { ...recovered.portfolio, complete: false, unrealized: null, knownUnrealized: null, total: null },
    issues: [{ severity: 'warning', code: 'BOOK_UNAVAILABLE', title: 'Position book incomplete', detail: 'Some engines did not report their book.' }],
  };
  respond(b.requests[11], incompleteEmpty);
  await flush();
  ok(/incomplete|unavailable|unknown/i.test(b.get('positionsBody').innerHTML)
    && !/the book is flat/i.test(b.get('positionsBody').innerHTML),
    'an empty incomplete book reports missing evidence instead of claiming it is flat');
  ok(b.get('openPnl').textContent === '—' && !b.get('positionWarning').hidden,
    'an empty incomplete book keeps P&L unknown and displays its completeness warning');
  ok(!b.get('confirmHalt').disabled && /disk full/.test(b.get('haltResult').textContent),
    'the partial-stop explanation remains visible after the status refresh settles');

  b.get('haltBtn').dispatch('click');
  b.get('confirmHalt').dispatch('click');
  const stopTimeout = [...b.timers].find(([, value]) => value.delay === 15000);
  ok(!!stopTimeout, 'stop requests also have a bounded acknowledgement timeout');
  b.timers.delete(stopTimeout[0]); stopTimeout[1].callback();
  await flush();
  ok(/timed out/i.test(b.get('haltResult').textContent) && b.requests.length === 14
    && b.requests[13].url === '/api/dashboard',
    'a timed-out stop reports uncertainty and still refreshes actual engine status');
  respond(b.requests[13], recovered);
  await flush();
  ok(!b.get('confirmHalt').disabled,
    'the stop control is released after verification of a timed-out acknowledgement');
  console.log(`\n${checks} assertions passed`);
})().catch(error => { console.error(error); process.exitCode = 1; });
